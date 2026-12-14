/* =====================================================================
   Importar Funnel · Misión Campaña Kallpawasi
   Lee el Excel del Funnel en el navegador, cruza por DNI, correo y celular
   con los candidatos de la base y actualiza las columnas de aptitud
   (Evaluación GH, Entrevista cliente, Motivo de descarte, Estatus Funnel).
   No elimina candidatos. También renueva la lista de exclusión que usa el
   conector de Google Sheets para los nuevos postulantes.
   ===================================================================== */
"use strict";

const FN = {
  normDoc(t){ if(t===null||t===undefined) return null; const s=String(t); const a=s.replace(/[\s.\-]/g,'');
    const r=/^[0-9]+$/.test(a) ? a.replace(/^0+/,'') : s.replace(/\s/g,'').toUpperCase(); return r||null; },
  normTel(t){ let d=String(t??'').replace(/\D/g,''); if(d.length===11 && d.startsWith('51')) d=d.slice(2); return d.length>=7?d:null; },
  normMail(t){ const s=String(t??''); return s.includes('@') ? s.trim().toLowerCase() : null; },
  sinTilde: s => String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().trim(),
  apt(v){ const s=FN.sinTilde(v); return s==='APTO'?'Apto':s==='NO APTO'?'No Apto':s==='EN PROCESO'?'En Proceso':null; },
  fecha(v){ if(v instanceof Date && !isNaN(v)) return v; if(typeof v==='number') return new Date(Math.round((v-25569)*864e5)); const d=new Date(v); return isNaN(d)?null:d; },
  async huella(tipo, v){ const b=await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tipo+':'+v));
    return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('').slice(0,24); }
};

async function leerFunnel(file, avisar){
  const X = await cargarXLSX();
  avisar('Leyendo el archivo (puede tardar unos segundos)…');
  const buf = await file.arrayBuffer();
  await new Promise(r=>setTimeout(r,30));
  const wb = X.read(buf, { type:'array', cellDates:true, dense:true, sheets:['BASE DE DATOS'] });
  const ws = wb.Sheets['BASE DE DATOS'];
  if(!ws) throw new Error('El archivo no tiene la hoja "BASE DE DATOS". ¿Es el Funnel?');
  const filas = X.utils.sheet_to_json(ws, { header:1, raw:true, defval:null });
  const iCab = filas.slice(0,6).findIndex(f=>f.some(v=>FN.sinTilde(v)==='DNI / C.E.'));
  if(iCab<0) throw new Error('No encontré la columna "DNI / C.E." en la hoja BASE DE DATOS.');
  const cab = filas[iCab].map(FN.sinTilde);
  const col = n => cab.indexOf(n);
  const C = { fecha:col('FECHA DE CONTACTO'), dni:col('DNI / C.E.'), tel:col('NUMERO DE TELEFONO'), mail:col('CORREO'),
    gh:col('EVALUACION GH'), cli:col('ENTREVISTA CLIENTE'), est:col('ESTATUS FINAL'), micro:col('ETAPA MICRO'), puesto:col('PUESTO') };
  const faltan = Object.entries(C).filter(([k,v])=>v<0 && k!=='puesto').map(([k])=>k);
  if(faltan.length) throw new Error('Faltan columnas en el Funnel: '+faltan.join(', '));
  const regs = [];
  for(let i=iCab+1;i<filas.length;i++){ const f=filas[i]; if(!f) continue;
    const dni=FN.normDoc(f[C.dni]), tel=FN.normTel(f[C.tel]), mail=FN.normMail(f[C.mail]);
    if(!dni && !tel && !mail) continue;
    regs.push({ fila:i, dni, tel, mail, fecha:FN.fecha(f[C.fecha]), gh:FN.apt(f[C.gh]), cli:FN.apt(f[C.cli]),
      est:FN.sinTilde(f[C.est])||null, micro:(f[C.micro]? String(f[C.micro]).trim().toUpperCase() : null), puesto:f[C.puesto]||'' }); }
  return regs;
}

/* Registro más reciente del Funnel para cada candidato de la base */
function cruzar(regs, modo){
  const idx = new Map(); // clave -> registro más reciente
  const masNuevo = (a,b) => !a ? b : ((b.fecha||0) > (a.fecha||0) || ((b.fecha||0)-(a.fecha||0)===0 && b.fila>a.fila)) ? b : a;
  regs.forEach(r=>{ [['d',r.dni],['t',r.tel],['m',r.mail]].forEach(([t,v])=>{ if(v){ const k=t+v; idx.set(k, masNuevo(idx.get(k), r)); } }); });
  const cambios=[], detalle=[]; let coinciden=0;
  const etiqueta={evaluacion_gh:'Evaluación GH', aptitud_cliente:'Entrevista cliente', motivo_descarte:'Motivo de descarte', estatus_funnel:'Estatus Funnel'};
  S.rows.forEach(c=>{
    let rec=null; [['d',FN.normDoc(c.dni)],['t',FN.normTel(c.celular)],['m',FN.normMail(c.correo)]].forEach(([t,v])=>{ if(v && idx.has(t+v)) rec=masNuevo(rec, idx.get(t+v)); });
    if(!rec) return; coinciden++;
    const ch={}; const poner=(campo, v)=>{ if(v===null||v===undefined||v==='') return; const antes=c[campo]??null;
      if(antes===v) return; if(modo==='vacios' && antes) return; ch[campo]=v; detalle.push({ c, campo:etiqueta[campo], antes, despues:v }); };
    poner('evaluacion_gh', rec.gh);
    if(rec.gh==='Apto' && (rec.cli==='Apto' || rec.cli==='No Apto')) poner('aptitud_cliente', rec.cli);
    poner('motivo_descarte', rec.micro);
    const est = rec.est ? rec.est + (rec.fecha ? ' · ' + rec.fecha.toLocaleDateString('es-PE') : '') : null;
    if(est && c.estatus_funnel!==est) { ch.estatus_funnel=est; }
    if(Object.keys(ch).length) cambios.push({ id:c.id, ...ch });
  });
  return { cambios, detalle, coinciden };
}

async function huellasExclusion(regs, avisar){
  const set=new Set(); let n=0;
  for(const r of regs){ if(r.est!=='CONTRATADO' && r.est!=='NO CONTRATADO') continue;
    for(const [t,v] of [['dni',r.dni],['mail',r.mail],['tel',r.tel]]) if(v) set.add(await FN.huella(t,v));
    if(++n % 2000 === 0) avisar(`Preparando lista de exclusión… ${n.toLocaleString('es-PE')} registros`); }
  return [...set];
}

async function abrirImportarFunnel(){
  $('#menu-lista').classList.add('oculto');
  const { data:ult } = await sb.from('funnel_importaciones').select('*').order('fecha',{ascending:false}).limit(1);
  const u = ult && ult[0];
  const v = modal('Importar Funnel', `
    <p style="margin-top:0">Sube el Excel del Funnel (hoja <b>BASE DE DATOS</b>). Se cruza por <b>DNI, correo y celular</b> con los candidatos de la base y se actualizan <b>Evaluación GH, Entrevista cliente, Motivo de descarte</b> y <b>Estatus Funnel</b> con el registro más reciente de cada persona. <b>No se elimina a nadie.</b></p>
    ${u?`<p style="font-size:12px;color:#6E6466">Última importación: ${new Date(u.fecha).toLocaleString('es-PE')} por ${esc(u.usuario||'-')} · ${esc(u.archivo||'')} · ${u.actualizados} candidato(s) actualizados.</p>`:''}
    <div class="campo"><label for="fn-arch">Archivo del Funnel (.xlsx)</label><input type="file" id="fn-arch" accept=".xlsx,.xlsm,.xls"></div>
    <div class="campo"><label>Si la app ya tiene un valor distinto</label>
      <label style="display:flex;gap:8px;font-weight:400;margin:4px 0"><input type="radio" name="fn-modo" value="todo" checked> Usar el del Funnel (sobrescribir)</label>
      <label style="display:flex;gap:8px;font-weight:400;margin:4px 0"><input type="radio" name="fn-modo" value="vacios"> Conservar el de la app; solo completar vacíos</label></div>
    <label style="display:flex;gap:8px;margin:6px 0"><input type="checkbox" id="fn-excl" checked> Actualizar también la lista de exclusión de nuevos postulantes (Contratado / No Contratado)</label>
    <div id="fn-estado" class="msg" style="min-height:20px"></div>
    <div id="fn-prev"></div>`,
    [['Cancelar','',()=>true],['Aplicar cambios','primario',async m=>{ await aplicar(m); return false; }]], 'ancho');
  const btnAplicar = v.querySelector('footer .btn.primario'); btnAplicar.disabled=true;
  let regs=null, res=null, archivo='';
  const avisar = t => { v.querySelector('#fn-estado').className='msg'; v.querySelector('#fn-estado').textContent=t; };
  const calcular = () => {
    res = cruzar(regs, v.querySelector('[name=fn-modo]:checked').value);
    const porCampo={}; res.detalle.forEach(d=>porCampo[d.campo]=(porCampo[d.campo]||0)+1);
    const conf = res.detalle.filter(d=>d.antes).length;
    v.querySelector('#fn-prev').innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0">
        <div class="kpi"><b>${regs.length.toLocaleString('es-PE')}</b><span>Registros en el Funnel</span></div>
        <div class="kpi lil"><b>${res.coinciden}</b><span>Candidatos que coinciden</span></div>
        <div class="kpi mag"><b>${res.cambios.length}</b><span>Candidatos a actualizar</span></div>
        <div class="kpi nar"><b>${conf}</b><span>Cambian un valor de la app</span></div></div>
      ${Object.keys(porCampo).length?`<p style="font-size:12px;margin:4px 0">${Object.entries(porCampo).map(([k,n])=>`${esc(k)}: <b>${n}</b>`).join(' · ')}</p>`:''}
      ${res.detalle.length?`<div style="max-height:260px;overflow:auto;border:1px solid var(--linea);border-radius:8px"><table style="width:100%;font-size:12px;border-collapse:collapse">
        <thead><tr><th style="position:sticky;top:0;padding:6px">Candidato</th><th style="position:sticky;top:0;padding:6px">Columna</th><th style="position:sticky;top:0;padding:6px">En la app</th><th style="position:sticky;top:0;padding:6px">Funnel</th></tr></thead>
        <tbody>${res.detalle.slice(0,300).map(d=>`<tr><td style="padding:5px 6px;border-bottom:1px solid #eee">${esc([d.c.nombre,d.c.apellido_paterno].filter(Boolean).join(' '))} · ${esc(d.c.dni||'')}</td><td style="padding:5px 6px;border-bottom:1px solid #eee">${esc(d.campo)}</td><td style="padding:5px 6px;border-bottom:1px solid #eee;color:#888">${esc(d.antes||'—')}</td><td style="padding:5px 6px;border-bottom:1px solid #eee;font-weight:600">${esc(d.despues)}</td></tr>`).join('')}</tbody></table></div>
        ${res.detalle.length>300?`<p style="font-size:11px;color:#888">Mostrando 300 de ${res.detalle.length} cambios.</p>`:''}`
        : '<p>No hay cambios de aptitud: la base ya está al día con este Funnel.</p>'}`;
    btnAplicar.disabled = !(res.cambios.length || v.querySelector('#fn-excl').checked);
  };
  v.querySelector('#fn-arch').onchange = async e => {
    const f=e.target.files[0]; if(!f) return; archivo=f.name; btnAplicar.disabled=true; v.querySelector('#fn-prev').innerHTML='';
    try{ regs = await leerFunnel(f, avisar); avisar(`Listo: ${regs.length.toLocaleString('es-PE')} registros leídos de ${f.name}. Revisa los cambios y pulsa "Aplicar cambios".`); calcular(); }
    catch(err){ v.querySelector('#fn-estado').className='msg error'; v.querySelector('#fn-estado').textContent=errMsg(err); }
  };
  v.querySelectorAll('[name=fn-modo]').forEach(r=>r.onchange=()=>{ if(regs) calcular(); });
  v.querySelector('#fn-excl').onchange=()=>{ if(regs) calcular(); };

  async function aplicar(m){
    if(!regs || !res) return;
    const excl = m.querySelector('#fn-excl').checked;
    if(!confirm(`¿Aplicar ${res.cambios.length} actualización(es) de aptitud${excl?' y renovar la lista de exclusión de nuevos postulantes':''}?\nNo se eliminará ningún candidato.`)) return;
    btnAplicar.disabled=true;
    try{
      avisar('Actualizando candidatos…');
      let idLog=null;
      for(let i=0;i<Math.max(res.cambios.length,1);i+=200){
        const lote=res.cambios.slice(i,i+200);
        const { data, error } = await sb.rpc('importar_funnel',{ p_archivo:archivo, p_filas:regs.length, p_coincidencias:res.coinciden, p_cambios:lote });
        if(error) throw error; if(!idLog) idLog=data;
      }
      let nh=null;
      if(excl){
        const hs = await huellasExclusion(regs, avisar);
        avisar('Enviando lista de exclusión…');
        for(let i=0;i<hs.length;i+=5000){ const { error } = await sb.rpc('funnel_huellas',{ p_fase:i===0?'inicio':'agregar', p_hashes:hs.slice(i,i+5000) }); if(error) throw error; }
        const { data, error } = await sb.rpc('funnel_huellas',{ p_fase:'fin', p_hashes:null, p_log:idLog }); if(error) throw error; nh=data;
      }
      await cargarFilas(); await cargarConfig(); render();
      m.remove();
      toast(`Funnel importado: ${res.cambios.length} candidato(s) actualizados${nh?` · ${nh.toLocaleString('es-PE')} huellas de exclusión`:''}.`,'ok');
    }catch(err){ v.querySelector('#fn-estado').className='msg error'; v.querySelector('#fn-estado').textContent='No se pudo completar: '+errMsg(err); btnAplicar.disabled=false; }
  }
}
$('#m-funnel').onclick = abrirImportarFunnel;
