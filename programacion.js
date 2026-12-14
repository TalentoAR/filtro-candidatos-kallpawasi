/* =====================================================================
   Programación de entrevistas · Misión Campaña Kallpawasi
   Tablero semanal: aptos GH → cupos de entrevista (reglas de la hoja
   "Horarios Entrevista"), bloqueo por cupo, 2º candidato y agenda.
   Usa los globales del script principal: S, sb, $, esc, toast, errMsg,
   modal, abrirFicha, cargarXLSX, guardarVista, render.
   ===================================================================== */
"use strict";

const HORAS = ['09:00','09:30','10:00','10:30','11:00','11:30','12:00','12:30','13:00','13:30','14:00','14:30','15:00','15:30','16:00','16:30'];
const DIAS = ['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'];
const DIAS_CORTO = ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
// Reglas de la hoja "Horarios Entrevista". L = libre · A = almuerzo (horas en rojo) · N = no se programa
const REGLAS = [
  /* Lun */ 'NNNNNN' + 'AAAAAA' + 'LLLL',
  /* Mar */ 'LLLLLL' + 'LLAAAA' + 'LLLL',
  /* Mié */ 'LLLLLL' + 'LLAAAA' + 'LLLL',
  /* Jue */ 'LLLLLL' + 'AAAANN' + 'NNLL',
  /* Vie */ 'LLLLLL' + 'LLAAAA' + 'LLLL',
  /* Sáb */ 'LLLLNN' + 'AANNNN' + 'NNNN',
  /* Dom */ 'NNNNNN' + 'NNNNNN' + 'NNNN'
];
const MOTIVO_N = ['No programar', '', '', 'Sin cupo', '', 'Sin cupo', 'Sin programación'];
const NOTAS = ['Solo por la tarde', '', 'Pastelería: 9:00, 9:30, 10:00, 3:00 y 3:30', '', '', 'Solo lavador, cocina y empaque', 'Sin programación'];
const PASTELERIA_MIE = ['09:00','09:30','10:00','15:00','15:30'];
const CON_INGRESO = [1,2,3,4];          // martes a viernes: si hay ingreso, solo por la tarde

const P = { lunes:null, entrevistas:[], ingresos:{}, cargado:false, canal:null, sel:null, q:'', pos:'', rec:'', arrastre:null };

const nrm = s => String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const ymd = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const hoyYmd = () => ymd(new Date());
function lunesDe(d){ const x=new Date(d.getFullYear(),d.getMonth(),d.getDate()); const w=(x.getDay()+6)%7; x.setDate(x.getDate()-w); return x; }
function diaN(i){ const d=new Date(P.lunes); d.setDate(d.getDate()+i); return d; }
function horaTxt(h){ const [H,M]=h.split(':').map(Number); const h12=H>12?H-12:H; return `${h12}:${String(M).padStart(2,'0')} ${H<12?'am':'pm'}`; }
function fechaTxt(f){ const d=new Date(f+'T00:00:00'); return `${DIAS_CORTO[(d.getDay()+6)%7]} ${d.getDate()}/${String(d.getMonth()+1).padStart(2,'0')}`; }
const esPasteleria = pos => nrm(pos).includes('pasteler');
const esLavador = pos => nrm(pos).includes('lavador');
const okSabado = pos => /lavador|cocina|empaque/.test(nrm(pos));
const cand = id => S.rows.find(r=>r.id===id);
const nombreDe = r => r ? [r.nombre, r.apellido_paterno, r.apellido_materno].filter(Boolean).join(' ') || '(sin nombre)' : '(candidato eliminado)';
const nombreCorto = r => r ? [r.nombre ? r.nombre.split(' ')[0] : '', r.apellido_paterno].filter(Boolean).join(' ') : '—';

/* Estado de un cupo (sin contar asignaciones) */
function estadoBase(di, hora){
  const c = REGLAS[di][HORAS.indexOf(hora)];
  const f = ymd(diaN(di));
  if(c==='A') return { st:'alm', txt:'Almuerzo' };
  if(c==='N') return { st:'no', txt:MOTIVO_N[di] || 'Sin cupo' };
  if(CON_INGRESO.includes(di) && P.ingresos[f] && hora < '12:00') return { st:'no', txt:'Ingreso' };
  if(f < hoyYmd()) return { st:'pasado', txt:'' };
  return { st:'libre', pas: di===2 && PASTELERIA_MIE.includes(hora) };
}
const enCupo = (f,h) => P.entrevistas.filter(e=>e.fecha===f && e.hora===h).sort((a,b)=>a.orden-b.orden);

/* Validación de reglas de posición */
function validarRegla(r, di, hora){
  const pos = r?.posicion || '';
  if(di===2 && esPasteleria(pos) && !PASTELERIA_MIE.includes(hora)) return 'Los miércoles, pastelería solo se programa a las 9:00, 9:30, 10:00, 3:00 y 3:30.';
  if(di===5 && !okSabado(pos)) return `Los sábados solo se programan lavadores, ayudantes de cocina y operarios de empaque (este candidato es "${pos||'sin posición'}").`;
  return null;
}

/* ===================== Datos ===================== */
async function cargarProg(){
  const [e, i] = await Promise.all([ sb.from('entrevistas').select('*').order('fecha').order('hora'), sb.from('dias_ingreso').select('*') ]);
  if(e.error){ toast('No se pudo cargar la programación: '+errMsg(e.error),'error'); return; }
  P.entrevistas = e.data; P.ingresos = {}; (i.data||[]).forEach(x=>{ if(x.ingreso) P.ingresos[x.fecha]=true; });
  P.cargado = true;
}
function suscribirProg(){
  if(P.canal) sb.removeChannel(P.canal);
  P.canal = sb.channel('programacion')
    .on('postgres_changes',{event:'*',schema:'public',table:'entrevistas'},p=>{
      if(p.eventType==='DELETE') P.entrevistas = P.entrevistas.filter(x=>x.id!==p.old.id);
      else { const i=P.entrevistas.findIndex(x=>x.id===p.new.id); if(i>=0) P.entrevistas[i]=p.new; else P.entrevistas.push(p.new); }
      programarProg();
    })
    .on('postgres_changes',{event:'*',schema:'public',table:'dias_ingreso'},p=>{
      if(p.eventType==='DELETE') delete P.ingresos[p.old.fecha]; else { if(p.new.ingreso) P.ingresos[p.new.fecha]=true; else delete P.ingresos[p.new.fecha]; }
      programarProg();
    }).subscribe();
}
let tProg=null; function programarProg(){ clearTimeout(tProg); tProg=setTimeout(()=>{ if(visibleProg()) renderProg(); },100); }
const visibleProg = () => !$('#vista-prog').classList.contains('oculto');

/* ===================== Pestañas ===================== */
async function irA(tab, guardar=true){
  document.querySelectorAll('.pestanas button').forEach(b=>b.classList.toggle('on', b.dataset.tab===tab));
  $('#vista-cand').classList.toggle('oculto', tab!=='cand');
  $('#vista-prog').classList.toggle('oculto', tab!=='prog');
  document.querySelectorAll('.solo-cand').forEach(b=>b.classList.toggle('oculto', tab!=='cand'));
  if(guardar && S.vista.pestana!==tab){ S.vista.pestana=tab; guardarVista(); }
  if(tab==='prog'){
    if(!P.lunes) P.lunes = lunesDe(new Date());
    if(!P.cargado){ $('#vista-prog').innerHTML='<p style="padding:30px">Cargando programación…</p>'; await cargarProg(); suscribirProg(); }
    renderProg();
  }
}
document.querySelectorAll('.pestanas button').forEach(b=>b.onclick=()=>irA(b.dataset.tab));
let progIniciado=false;
window.progAlRenderizar = () => {
  if(!progIniciado && S.perfil){ progIniciado=true; if(S.vista.pestana==='prog') irA('prog', false); }
  else if(visibleProg()) programarProg();
};

/* ===================== Render ===================== */
function aptosPendientes(){
  const prog = new Set(P.entrevistas.map(e=>e.candidato_id));
  // ya evaluados por el cliente (en la app o en el Funnel) no vuelven a la lista
  return S.rows.filter(r=>r.evaluacion_gh==='Apto' && !r.aptitud_cliente && !/^(CONTRATADO|NO CONTRATADO)/.test(r.estatus_funnel||'') && !prog.has(r.id));
}
function renderProg(){
  const cont=$('#vista-prog'); const scroll=cont.scrollTop;
  const fechas=[0,1,2,3,4,5,6].map(i=>ymd(diaN(i)));
  const semana=P.entrevistas.filter(e=>e.fecha>=fechas[0] && e.fecha<=fechas[6]).sort((a,b)=>(a.fecha+a.hora+a.orden).localeCompare(b.fecha+b.hora+b.orden));
  const pend=aptosPendientes();
  const posiciones={}; pend.forEach(r=>{ const k=r.posicion||'Sin posición'; posiciones[k]=(posiciones[k]||0)+1; });
  const q=nrm(P.q);
  const lista=pend.filter(r=>(!P.pos || (r.posicion||'Sin posición')===P.pos) && (!P.rec || r.reclutador===P.rec) &&
    (!q || nrm([r.nombre,r.apellido_paterno,r.apellido_materno,r.dni,r.celular].join(' ')).includes(q)));
  const conResultado=semana.filter(e=>e.aptitud_cliente || e.asistencia==='No asistió').length;
  const d0=diaN(0), d6=diaN(6);
  const meses=['ene','feb','mar','abr','may','jun','jul','ago','set','oct','nov','dic'];
  const rango=`${d0.getDate()}${d0.getMonth()!==d6.getMonth()?' '+meses[d0.getMonth()]:''} – ${d6.getDate()} ${meses[d6.getMonth()]} ${d6.getFullYear()}`;
  const selC = P.sel ? cand(P.sel) : null;

  // cabeceras de día
  const cab = DIAS.map((dn,di)=>{
    const f=fechas[di]; let libres=0;
    HORAS.forEach(h=>{ const b=estadoBase(di,h); if(b.st==='libre' && enCupo(f,h).length===0) libres++; });
    const toggle = CON_INGRESO.includes(di) ? `<label class="pg-ing"><input type="checkbox" data-ing="${f}" ${P.ingresos[f]?'checked':''} ${f<hoyYmd()?'disabled':''}> Hay ingreso</label>` : '';
    return `<div class="pg-dia ${f===hoyYmd()?'hoy':''}"><b>${dn}</b><span>${new Date(f+'T00:00:00').getDate()} ${meses[new Date(f+'T00:00:00').getMonth()]} · ${di===6?'—':libres+' libres'}</span>${toggle}${NOTAS[di]?`<em>${esc(NOTAS[di])}</em>`:''}</div>`;
  }).join('');

  // celdas
  const filas = HORAS.map(h=>`<div class="pg-hora">${horaTxt(h)}</div>` + DIAS.map((_,di)=>{
    const f=fechas[di], b=estadoBase(di,h), asg=enCupo(f,h);
    if(asg.length){
      const chips=asg.map(e=>{ const r=cand(e.candidato_id); const res=e.aptitud_cliente?` · ${e.aptitud_cliente}`:e.asistencia==='No asistió'?' · No asistió':'';
        return `<div class="pg-asig" draggable="true" data-eid="${e.id}" title="${esc(nombreDe(r))} · ${esc(r?.posicion||'')} · ${esc(r?.reclutador||'')}"><svg width="9" height="10" viewBox="0 0 10 11" aria-hidden="true"><rect x="1" y="5" width="8" height="6" rx="1" fill="currentColor"/><path d="M3 5V3.5a2 2 0 0 1 4 0V5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><span>${esc(nombreCorto(r))}</span><small>${esc((r?.posicion||'').replace('Ayudante de ','Ay. '))}${esc(res)}</small></div>`; }).join('');
      const mas = asg.length===1 && b.st!=='pasado' ? `<button class="pg-mas" data-f="${f}" data-h="${h}" title="Agregar un 2º candidato a este cupo" aria-label="Agregar 2º candidato">+2º</button>` : '';
      return `<div class="pg-c ocupado ${asg.length>1?'doble':''}" data-f="${f}" data-h="${h}" data-di="${di}">${chips}${mas}</div>`;
    }
    if(b.st==='alm') return `<div class="pg-c alm">Almuerzo</div>`;
    if(b.st==='no') return `<div class="pg-c no">${esc(b.txt)}</div>`;
    if(b.st==='pasado') return `<div class="pg-c pasado"></div>`;
    return `<div class="pg-c libre ${b.pas?'pas':''} ${selC?'destino':''}" data-f="${f}" data-h="${h}" data-di="${di}">${b.pas?'<span>Pastelería</span>':''}</div>`;
  }).join('')).join('');

  // agenda
  const opt=(col,v)=>{ const ops=(S.opts[col]||[]).map(o=>o.valor); return `<option value="">—</option>`+(v&&!ops.includes(v)?`<option selected>${esc(v)}</option>`:'')+ops.map(o=>`<option ${o===v?'selected':''}>${esc(o)}</option>`).join(''); };
  const agenda = semana.map(e=>{ const r=cand(e.candidato_id);
    const falta = (e.aptitud_cliente==='No Apto' || e.asistencia==='No asistió') && !e.motivo_descarte;
    return `<tr data-eid="${e.id}"><td>${fechaTxt(e.fecha)}</td><td>${horaTxt(e.hora)}${e.orden===2?' <span class="pg-2">2º</span>':''}</td>
      <td><button class="pg-link" data-ficha="${e.candidato_id}">${esc(nombreDe(r))}</button></td><td>${esc(r?.posicion||'')}</td><td>${esc(r?.celular||'')}</td><td>${esc(r?.reclutador||'')}</td>
      <td><select data-campo="asistencia" aria-label="Asistencia">${opt('asistencia',e.asistencia)}</select></td>
      <td><select data-campo="aptitud_cliente" aria-label="Aptitud cliente" class="${e.aptitud_cliente==='Apto'?'ok':e.aptitud_cliente==='No Apto'?'mal':''}">${opt('aptitud_cliente',e.aptitud_cliente)}</select></td>
      <td><select data-campo="motivo_descarte" aria-label="Motivo de descarte" class="${falta?'falta':''}">${opt('motivo_descarte',e.motivo_descarte)}</select></td>
      <td><button class="pg-lib" data-liberar="${e.id}" title="Liberar cupo" aria-label="Liberar cupo">✕</button></td></tr>`; }).join('');

  cont.innerHTML = `
  <div class="pg">
    <div class="pg-top">
      <div style="flex:1;min-width:280px"><h2 class="pg-h">Programación de entrevistas</h2>
        <p class="pg-sub">Arrastra a un candidato Apto GH a un cupo libre (o haz clic en el candidato y luego en el cupo). El cupo queda bloqueado para todo el equipo.</p></div>
      <div class="pg-semana"><button id="pg-ant" aria-label="Semana anterior">‹</button><span>Semana ${rango}</span><button id="pg-sig" aria-label="Semana siguiente">›</button><button id="pg-hoy" class="btn chico">Hoy</button></div>
    </div>
    <div class="pg-leyenda"><span><i class="lg libre"></i>Libre</span><span><i class="lg alm"></i>Almuerzo</span><span><i class="lg no"></i>No programar / ingreso</span><span><i class="lg pas"></i>Cupo para pastelería</span><span><i class="lg asig"></i>Asignado (bloqueado)</span><span><b>+2º</b> agrega un segundo candidato al cupo</span></div>
    ${selC?`<div class="pg-aviso">Asignando a <b>${esc(nombreDe(selC))}</b> (${esc(selC.posicion||'')}): haz clic en un cupo libre. <button class="btn chico" id="pg-cancelar">Cancelar</button></div>`:''}
    <div class="pg-cuerpo">
      <aside class="pg-lista">
        <div class="pg-lista-cab"><h3>Aptos GH por programar</h3><b>${pend.length}</b></div>
        <input type="text" id="pg-q" placeholder="Nombre, DNI o celular" value="${esc(P.q)}" aria-label="Buscar candidato">
        <div class="pg-chips"><button data-pos="" class="${!P.pos?'on':''}">Todos</button>${Object.entries(posiciones).sort((a,b)=>b[1]-a[1]).map(([k,n])=>`<button data-pos="${esc(k)}" class="${P.pos===k?'on':''}">${esc(k.replace('Ayudante de ','Ay. '))} ${n}</button>`).join('')}</div>
        <select id="pg-rec" aria-label="Reclutador"><option value="">Todos los reclutadores</option>${(S.opts.reclutador||[]).map(o=>`<option ${P.rec===o.valor?'selected':''}>${esc(o.valor)}</option>`).join('')}</select>
        <div class="pg-cands">${lista.map(r=>`<div class="pg-cand ${P.sel===r.id?'sel':''}" draggable="true" data-cid="${r.id}" tabindex="0" role="button" aria-label="Asignar a ${esc(nombreDe(r))}">
            <svg width="10" height="18" viewBox="0 0 10 18" aria-hidden="true"><g fill="#B9AAAD"><circle cx="2" cy="3" r="1.5"/><circle cx="8" cy="3" r="1.5"/><circle cx="2" cy="9" r="1.5"/><circle cx="8" cy="9" r="1.5"/><circle cx="2" cy="15" r="1.5"/><circle cx="8" cy="15" r="1.5"/></g></svg>
            <div><b>${esc(nombreDe(r))}</b><small>${esc(r.posicion||'Sin posición')} · ${esc(r.reclutador||'Sin reclutador')} · ${esc(r.celular||'')}</small></div></div>`).join('') ||
            `<p class="pg-vacio">${pend.length?'Ningún candidato coincide con el filtro.':'No hay candidatos Aptos GH pendientes. Marca "Apto" en Evaluación GH en la pestaña Candidatos.'}</p>`}</div>
      </aside>
      <section class="pg-tablero">
        <div class="pg-grid"><div></div>${cab}${filas}</div>
        <p class="pg-nota">Lavadores: validar el horario con Hugo Iturrizaga antes de confirmar. Si marcas "Hay ingreso", ese día solo se programa por la tarde.</p>
      </section>
    </div>
    <section class="pg-agenda">
      <div class="pg-agenda-cab"><h2 class="pg-h2">Agenda de la semana</h2><span>${semana.length} entrevista(s) programada(s) · ${conResultado} con resultado</span><span style="flex:1"></span><button class="btn chico" id="pg-xlsx">⬇ Exportar agenda a Excel</button></div>
      <div style="overflow-x:auto"><table class="pg-tabla"><thead><tr><th style="width:9%">Fecha</th><th style="width:8%">Hora</th><th style="width:18%">Candidato</th><th style="width:12%">Puesto</th><th style="width:9%">Celular</th><th style="width:8%">Reclutador</th><th style="width:10%">Asistencia</th><th style="width:10%">Aptitud cliente</th><th style="width:14%">Motivo de descarte</th><th style="width:2%"></th></tr></thead>
      <tbody>${agenda || '<tr><td colspan="10" class="pg-vacio">Aún no hay entrevistas programadas esta semana.</td></tr>'}</tbody></table></div>
    </section>
  </div>`;
  cont.scrollTop = scroll;
  enlazarProg();
}

/* ===================== Interacción ===================== */
function enlazarProg(){
  const cont=$('#vista-prog');
  $('#pg-ant').onclick=()=>{ P.lunes.setDate(P.lunes.getDate()-7); renderProg(); };
  $('#pg-sig').onclick=()=>{ P.lunes.setDate(P.lunes.getDate()+7); renderProg(); };
  $('#pg-hoy').onclick=()=>{ P.lunes=lunesDe(new Date()); renderProg(); };
  const cancel=$('#pg-cancelar'); if(cancel) cancel.onclick=()=>{ P.sel=null; renderProg(); };
  let tq=null; $('#pg-q').oninput=e=>{ clearTimeout(tq); tq=setTimeout(()=>{ P.q=e.target.value; const pos=e.target.selectionStart; renderProg(); const i=$('#pg-q'); i.focus(); i.setSelectionRange(pos,pos); },200); };
  $('#pg-rec').onchange=e=>{ P.rec=e.target.value; renderProg(); };
  cont.querySelectorAll('[data-pos]').forEach(b=>b.onclick=()=>{ P.pos=b.dataset.pos; renderProg(); });
  cont.querySelectorAll('[data-ing]').forEach(cb=>cb.onchange=()=>cambiarIngreso(cb.dataset.ing, cb.checked, cb));
  $('#pg-xlsx').onclick=exportarAgenda;

  // candidatos: arrastrar o seleccionar con clic / teclado
  cont.querySelectorAll('.pg-cand').forEach(el=>{
    el.ondragstart=e=>{ P.arrastre={tipo:'c', id:+el.dataset.cid}; e.dataTransfer.setData('text/plain','c:'+el.dataset.cid); e.dataTransfer.effectAllowed='move'; cont.classList.add('arrastrando'); };
    el.ondragend=()=>{ P.arrastre=null; cont.classList.remove('arrastrando'); };
    const elegir=()=>{ P.sel = P.sel===+el.dataset.cid ? null : +el.dataset.cid; renderProg(); };
    el.onclick=elegir; el.onkeydown=e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); elegir(); } };
  });
  // asignados: mover arrastrando o abrir detalle
  cont.querySelectorAll('.pg-asig').forEach(el=>{
    el.ondragstart=e=>{ e.stopPropagation(); P.arrastre={tipo:'e', id:+el.dataset.eid}; e.dataTransfer.setData('text/plain','e:'+el.dataset.eid); e.dataTransfer.effectAllowed='move'; cont.classList.add('arrastrando'); };
    el.ondragend=()=>{ P.arrastre=null; cont.classList.remove('arrastrando'); };
    el.onclick=e=>{ e.stopPropagation(); detalleCupo(+el.dataset.eid); };
  });
  cont.querySelectorAll('.pg-mas').forEach(b=>b.onclick=e=>{ e.stopPropagation(); elegirSegundo(b.dataset.f, b.dataset.h); });
  // destinos
  cont.querySelectorAll('.pg-c.libre, .pg-c.ocupado').forEach(c=>{
    c.ondragover=e=>{ e.preventDefault(); c.classList.add('sobre'); };
    c.ondragleave=()=>c.classList.remove('sobre');
    c.ondrop=e=>{ e.preventDefault(); c.classList.remove('sobre'); const d=e.dataTransfer.getData('text/plain')||'';
      const [t,id]=d.split(':'); if(!id) return;
      if(t==='c') asignar(+id, c.dataset.f, c.dataset.h, +c.dataset.di);
      if(t==='e') mover(+id, c.dataset.f, c.dataset.h, +c.dataset.di); };
    if(c.classList.contains('libre')) c.onclick=()=>{ if(P.sel) asignar(P.sel, c.dataset.f, c.dataset.h, +c.dataset.di); };
  });
  // agenda
  cont.querySelectorAll('.pg-tabla select[data-campo]').forEach(s=>s.onchange=()=>cambiarResultado(+s.closest('tr').dataset.eid, s.dataset.campo, s.value||null));
  cont.querySelectorAll('[data-liberar]').forEach(b=>b.onclick=()=>liberar(+b.dataset.liberar));
  cont.querySelectorAll('[data-ficha]').forEach(b=>b.onclick=()=>abrirFicha(+b.dataset.ficha));
}

async function asignar(cid, f, h, di, segundo=false){
  const r=cand(cid); if(!r){ toast('Candidato no encontrado','error'); return; }
  if(P.entrevistas.some(e=>e.candidato_id===cid)){ toast(`${nombreDe(r)} ya tiene una entrevista programada.`,'error'); return; }
  const b=estadoBase(di,h);
  if(b.st!=='libre'){ toast('Ese horario no está disponible.','error'); return; }
  const err=validarRegla(r,di,h); if(err){ toast(err,'error'); return; }
  const ocup=enCupo(f,h);
  if(ocup.length>=2){ toast('Este cupo ya tiene dos candidatos.','error'); return; }
  let orden=1;
  if(ocup.length===1){
    if(!segundo && !confirm(`Este cupo ya tiene a ${nombreDe(cand(ocup[0].candidato_id))}.\n¿Agregar a ${nombreDe(r)} como 2º candidato en el mismo horario?`)) return;
    orden=2;
  }
  const { data, error } = await sb.from('entrevistas').insert({ candidato_id:cid, fecha:f, hora:h, orden }).select();
  if(error){ await cargarProg(); renderProg();
    toast(/entrevistas_cupo_uq/.test(error.message) ? 'Otro reclutador acaba de tomar ese cupo. El tablero se actualizó.' : /entrevistas_cand_uq/.test(error.message) ? 'Este candidato ya fue programado por otro reclutador.' : errMsg(error),'error'); return; }
  if(!P.entrevistas.some(e=>e.id===data[0].id)) P.entrevistas.push(data[0]);
  P.sel=null; renderProg();
  toast(`${nombreDe(r)} programado el ${fechaTxt(f)} a las ${horaTxt(h)}${orden===2?' (2º candidato)':''}.`,'ok');
  if(esLavador(r.posicion)) toast('Lavador: recuerda validar el horario con Hugo Iturrizaga.');
}

async function mover(eid, f, h, di){
  const e=P.entrevistas.find(x=>x.id===eid); if(!e) return;
  if(e.fecha===f && e.hora===h) return;
  const r=cand(e.candidato_id);
  const b=estadoBase(di,h); if(b.st!=='libre'){ toast('Ese horario no está disponible.','error'); return; }
  const err=validarRegla(r,di,h); if(err){ toast(err,'error'); return; }
  const ocup=enCupo(f,h).filter(x=>x.id!==eid);
  if(ocup.length>=2){ toast('Este cupo ya tiene dos candidatos.','error'); return; }
  let orden=1;
  if(ocup.length===1){ if(!confirm(`Este cupo ya tiene a ${nombreDe(cand(ocup[0].candidato_id))}. ¿Mover a ${nombreDe(r)} como 2º candidato?`)) return; orden=2; }
  else if(!confirm(`¿Reprogramar a ${nombreDe(r)} del ${fechaTxt(e.fecha)} ${horaTxt(e.hora)} al ${fechaTxt(f)} ${horaTxt(h)}?`)) return;
  const { data, error } = await sb.from('entrevistas').update({ fecha:f, hora:h, orden }).eq('id',eid).select();
  if(error){ await cargarProg(); renderProg(); toast(/entrevistas_cupo_uq/.test(error.message)?'Otro reclutador acaba de tomar ese cupo. El tablero se actualizó.':errMsg(error),'error'); return; }
  await cargarProg(); renderProg(); toast('Entrevista reprogramada.','ok');
  if(esLavador(r?.posicion)) toast('Lavador: recuerda validar el nuevo horario con Hugo Iturrizaga.');
}

async function liberar(eid){
  const e=P.entrevistas.find(x=>x.id===eid); if(!e) return; const r=cand(e.candidato_id);
  const res = e.asistencia||e.aptitud_cliente||e.motivo_descarte ? '\nTambién se borrará el resultado registrado (asistencia / aptitud / motivo).' : '';
  if(!confirm(`¿Liberar el cupo de ${nombreDe(r)} (${fechaTxt(e.fecha)} ${horaTxt(e.hora)})?\nEl candidato vuelve a la lista de Aptos GH por programar.${res}`)) return;
  const { error } = await sb.from('entrevistas').delete().eq('id',eid);
  if(error){ toast(errMsg(error),'error'); return; }
  await cargarProg(); renderProg(); toast('Cupo liberado.','ok');
}

async function cambiarIngreso(f, val, cb){
  const asig=P.entrevistas.filter(e=>e.fecha===f && e.hora<'12:00');
  if(val && asig.length && !confirm(`Hay ${asig.length} entrevista(s) por la mañana ese día. Marcar ingreso bloquea la mañana para nuevas asignaciones, pero no las mueve. Reprográmalas si es necesario.\n\n¿Marcar "Hay ingreso"?`)){ cb.checked=false; return; }
  const { error } = val ? await sb.from('dias_ingreso').upsert({ fecha:f, ingreso:true }) : await sb.from('dias_ingreso').delete().eq('fecha',f);
  if(error){ toast(errMsg(error),'error'); cb.checked=!val; return; }
  if(val) P.ingresos[f]=true; else delete P.ingresos[f];
  renderProg();
}

async function cambiarResultado(eid, campo, v){
  const e=P.entrevistas.find(x=>x.id===eid); if(!e) return;
  const ch={ [campo]: v };
  if(campo==='asistencia' && v==='No asistió'){
    const m=(S.opts.motivo_descarte||[]).find(o=>nrm(o.valor).startsWith('no asistio'));
    if(m && !e.motivo_descarte){ ch.motivo_descarte=m.valor; }
    if(e.aptitud_cliente==='Apto') ch.aptitud_cliente=null;
  }
  if(campo==='aptitud_cliente' && v==='Apto'){ if(e.motivo_descarte) ch.motivo_descarte=null; if(!e.asistencia) ch.asistencia='Asistió'; }
  if(campo==='aptitud_cliente' && v==='No Apto' && !e.asistencia) ch.asistencia='Asistió';
  const { data, error } = await sb.from('entrevistas').update(ch).eq('id',eid).select();
  if(error){ toast(errMsg(error),'error'); renderProg(); return; }
  Object.assign(e, data[0]); renderProg();
  if((e.aptitud_cliente==='No Apto') && !e.motivo_descarte) toast('Registra el motivo de descarte.');
}

function detalleCupo(eid){
  const e=P.entrevistas.find(x=>x.id===eid); if(!e) return; const r=cand(e.candidato_id);
  const ocup=enCupo(e.fecha,e.hora);
  const v=modal(`${fechaTxt(e.fecha)} · ${horaTxt(e.hora)}${e.orden===2?' · 2º candidato':''}`, `
    <p style="margin:0 0 6px;font-size:15px"><b>${esc(nombreDe(r))}</b></p>
    <p style="margin:0 0 12px">${esc(r?.posicion||'')} · ${esc(r?.reclutador||'Sin reclutador')} · ${esc(r?.celular||'')} · DNI ${esc(r?.dni||'-')}</p>
    <p style="font-size:12px;color:#6E6466;margin:0">Programado por ${esc(e.created_by||'-')} · última modificación ${esc(e.updated_by||'-')}</p>
    ${esLavador(r?.posicion)?'<p style="color:#A0412F;font-weight:600;font-size:12px">Lavador: validar el horario con Hugo Iturrizaga.</p>':''}
    <p style="font-size:12px">Para reprogramar, arrastra el cupo a otro horario libre del tablero.</p>`,
    [['Liberar cupo','peligro',async()=>{ await liberar(eid); return true; }],
     ...(ocup.length===1 && estadoBase(((new Date(e.fecha+'T00:00:00').getDay()+6)%7),e.hora).st==='libre' ? [['Agregar 2º candidato','',()=>{ setTimeout(()=>elegirSegundo(e.fecha,e.hora),0); return true; }]] : []),
     ['Ver ficha','',()=>{ setTimeout(()=>abrirFicha(e.candidato_id),0); return true; }],
     ['Cerrar','primario',()=>true]]);
}

function elegirSegundo(f, h){
  const di=(new Date(f+'T00:00:00').getDay()+6)%7;
  const ocup=enCupo(f,h); if(ocup.length!==1) return;
  const pend=aptosPendientes().filter(r=>!validarRegla(r,di,h));
  if(!pend.length){ toast('No hay candidatos Aptos GH pendientes que puedan ir en este horario.','error'); return; }
  modal(`2º candidato · ${fechaTxt(f)} ${horaTxt(h)}`, `
    <p style="margin-top:0">Este cupo ya tiene a <b>${esc(nombreDe(cand(ocup[0].candidato_id)))}</b>. Elige a quién agregar en el mismo horario:</p>
    <div class="campo"><label for="pg-seg">Candidato</label><select id="pg-seg">${pend.map(r=>`<option value="${r.id}">${esc(nombreDe(r))} · ${esc(r.posicion||'')} · ${esc(r.reclutador||'')}</option>`).join('')}</select></div>`,
    [['Cancelar','',()=>true],['Agregar al cupo','primario',async v=>{ await asignar(+v.querySelector('#pg-seg').value, f, h, di, true); return true; }]]);
}

async function exportarAgenda(){
  const fechas=[0,6].map(i=>ymd(diaN(i)));
  const filas=P.entrevistas.filter(e=>e.fecha>=fechas[0]&&e.fecha<=fechas[1]).sort((a,b)=>(a.fecha+a.hora+a.orden).localeCompare(b.fecha+b.hora+b.orden));
  if(!filas.length){ toast('No hay entrevistas esta semana.','error'); return; }
  try{
    const X=await cargarXLSX();
    const cab=['HORA','FECHA DE ENTREVISTA','PUESTO','CANDIDATO','DNI','CELULAR','LUGAR','RECLUTADOR','ASISTENCIA','APTITUD CLIENTE','MOTIVO DE DESCARTE','PROGRAMADO POR'];
    const datos=filas.map(e=>{ const r=cand(e.candidato_id)||{};
      return [horaTxt(e.hora), new Date(e.fecha+'T00:00:00'), r.posicion||'', nombreDe(r), r.dni||'', r.celular||'', 'PLANTA ATE', r.reclutador||'', e.asistencia||'', e.aptitud_cliente||'', e.motivo_descarte||'', e.created_by||'']; });
    const ws=X.utils.aoa_to_sheet([cab,...datos],{cellDates:true,dateNF:'dd/mm/yyyy'});
    ws['!cols']=[10,14,22,32,11,12,12,12,12,14,32,14].map(w=>({wch:w}));
    ws['!autofilter']={ref:X.utils.encode_range({s:{r:0,c:0},e:{r:datos.length,c:cab.length-1}})};
    const wb=X.utils.book_new(); X.utils.book_append_sheet(wb,ws,'Entrevistas Kallpawasi');
    X.writeFile(wb,`Agenda_entrevistas_Kallpawasi_${fechas[0]}.xlsx`,{compression:true});
    toast(filas.length+' entrevistas exportadas','ok');
  }catch(err){ toast(errMsg(err),'error'); }
}

document.addEventListener('keydown',e=>{ if(e.key==='Escape' && P.sel && visibleProg() && !document.querySelector('.velo')){ P.sel=null; renderProg(); } });
