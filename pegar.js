/* =====================================================================
   Pegar, borrar y deshacer en celdas (tipo Excel / Sheets)
   - Ctrl+V: pega sobre la selección. Un solo valor llena todas las celdas
     seleccionadas; un bloque copiado de Excel se pega desde la primera celda.
   - Supr / Retroceso: borra las celdas seleccionadas.
   - Ctrl+Z: deshace el último pegado o borrado.
   Usa los globales del script principal: S, sb, $, toast, errMsg, selInfo,
   pintarSel, render, colDe, val, mostrar, norm, SOLO_LECTURA.
   ===================================================================== */
"use strict";

const DESHACER = [];   // pila de operaciones: [{ etiqueta, antes: [{id, clave, valor}] }]

/* TSV de Excel/Sheets → matriz (respeta celdas entre comillas con saltos de línea) */
function parsearTSV(t){
  t = t.replace(/\r\n?/g,'\n'); if(t.endsWith('\n')) t = t.slice(0,-1);
  const filas=[[]]; let celda='', dentro=false;
  for(let i=0;i<t.length;i++){ const ch=t[i];
    if(dentro){ if(ch==='"'){ if(t[i+1]==='"'){ celda+='"'; i++; } else dentro=false; } else celda+=ch; continue; }
    if(ch==='"' && celda==='') { dentro=true; continue; }
    if(ch==='\t'){ filas[filas.length-1].push(celda); celda=''; continue; }
    if(ch==='\n'){ filas[filas.length-1].push(celda); celda=''; filas.push([]); continue; }
    celda+=ch; }
  filas[filas.length-1].push(celda);
  return filas;
}

const vistaCandidatos = () => !$('#vista-cand').classList.contains('oculto');
const escribiendo = () => { const ae=document.activeElement; return ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable); };

/* Convierte un texto al valor que acepta la columna; devuelve {ok, v} */
function convertir(c, texto){
  const t = String(texto ?? '').trim();
  if(t==='') return { ok:true, v:null };
  if(c.tipo==='lista'){
    const op=(S.opts[c.clave]||[]).find(o=>norm(o.valor)===norm(t));
    return op ? { ok:true, v:op.valor } : { ok:false };
  }
  if(c.tipo==='numero'){ const n=Number(t.replace(/\s/g,'').replace(',','.')); return isNaN(n) ? { ok:false } : { ok:true, v:String(n) }; }
  if(c.tipo==='fecha'){
    const m=t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
    if(m){ const y=m[3].length===2?'20'+m[3]:m[3]; return { ok:true, v:`${y}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` }; }
    const d=new Date(t); return isNaN(d) ? { ok:false } : { ok:true, v:d.toISOString().slice(0,10) };
  }
  return { ok:true, v:t };
}

/* Envía cambios [{id, clave, valor}] en una sola transacción */
async function aplicarCeldas(lista, etiqueta, guardarDeshacer=true){
  if(!lista.length) return false;
  const porFila=new Map(), antes=[];
  for(const x of lista){
    const r=S.rows.find(f=>f.id===x.id), c=colDe(x.clave); if(!r||!c) continue;
    const previo = c.sistema ? (r[c.clave] ?? null) : ((r.extra||{})[c.clave] ?? null);
    if(String(previo??'')===String(x.valor??'')) continue;
    antes.push({ id:x.id, clave:x.clave, valor:previo });
    const p = porFila.get(x.id) || { id:x.id };
    if(c.sistema){ (p.set ||= {})[c.clave]=x.valor; } else { (p.extra ||= {})[c.clave]=x.valor; }
    porFila.set(x.id, p);
  }
  if(!porFila.size){ toast('No hay cambios que aplicar: los valores ya eran iguales.'); return 0; }
  const { error } = await sb.rpc('actualizar_celdas', { p_cambios:[...porFila.values()] });
  if(error){ toast('No se guardó ningún cambio: '+errMsg(error),'error'); return false; }
  // refrescar solo las filas tocadas
  const ids=[...porFila.keys()];
  for(let i=0;i<ids.length;i+=200){
    const { data } = await sb.from('candidatos').select('*').in('id', ids.slice(i,i+200));
    (data||[]).forEach(n=>{ const k=S.rows.findIndex(r=>r.id===n.id); if(k>=0) S.rows[k]=n; });
  }
  if(guardarDeshacer){ DESHACER.push({ etiqueta, antes }); if(DESHACER.length>20) DESHACER.shift(); }
  render();
  return antes.length;
}

/* ---------- Ctrl+V ---------- */
document.addEventListener('paste', async e=>{
  if(!S.csel || !vistaCandidatos() || escribiendo() || document.querySelector('.velo')) return;
  const texto=e.clipboardData && e.clipboardData.getData('text/plain'); if(texto==null) return;
  e.preventDefault();
  const info=selInfo(); if(!info) return;
  const mat=parsearTSV(texto);
  const filasVista=S._rs, colsVista=S._cols;
  const cambios=[], invalidos=[]; let protegidas=0;
  const agregar=(r,c,t)=>{
    if(SOLO_LECTURA.includes(c.clave)){ protegidas++; return; }
    const x=convertir(c,t); if(!x.ok){ invalidos.push(`${c.etiqueta}: "${t}"`); return; }
    cambios.push({ id:r.id, clave:c.clave, valor:x.v });
  };
  let destinoFilas, destinoCols;
  if(mat.length===1 && mat[0].length===1){
    // un solo valor: llena toda la selección
    info.rows.forEach(r=>info.cols.forEach(c=>agregar(r,c,mat[0][0])));
    destinoFilas=info.rows; destinoCols=info.cols;
  } else {
    // bloque: se pega desde la primera celda seleccionada, hacia abajo y a la derecha
    const f0=filasVista.indexOf(info.rows[0]), c0=colsVista.indexOf(info.cols[0]);
    destinoFilas=filasVista.slice(f0, f0+mat.length); destinoCols=colsVista.slice(c0, c0+Math.max(...mat.map(f=>f.length)));
    mat.forEach((fila,i)=>{ const r=filasVista[f0+i]; if(!r) return; fila.forEach((t,j)=>{ const c=colsVista[c0+j]; if(c) agregar(r,c,t); }); });
    if(f0+mat.length>filasVista.length) toast(`Se pegaron solo ${filasVista.length-f0} de ${mat.length} filas: no hay más filas en la vista.`);
  }
  if(!cambios.length){ toast(protegidas?'Esas columnas son de solo lectura.':'Ningún valor coincide con las opciones de la columna.','error'); return; }
  const celdas=cambios.length;
  if(invalidos.length && !confirm(`${invalidos.length} valor(es) no coinciden con las opciones del desplegable y se omitirán:\n\n${invalidos.slice(0,8).join('\n')}${invalidos.length>8?'\n…':''}\n\n¿Pegar los ${celdas} restantes?`)) return;
  if(celdas>50 && !confirm(`Vas a pegar en ${celdas} celdas (${new Set(cambios.map(x=>x.id)).size} candidatos). Puedes deshacerlo con Ctrl+Z.\n¿Continuar?`)) return;
  const n = await aplicarCeldas(cambios, 'pegado');
  if(n){
    // dejar seleccionado el rango pegado, como Excel
    const fv=destinoFilas.filter(Boolean); if(fv.length && destinoCols.length) S.csel={ tipo:'rango', a:{id:fv[0].id, c:destinoCols[0].clave}, b:{id:fv[fv.length-1].id, c:destinoCols[destinoCols.length-1].clave} };
    pintarSel();
    toast(`${n} celda(s) pegadas${protegidas?` · ${protegidas} de solo lectura omitidas`:''}. Ctrl+Z para deshacer.`,'ok');
  }
});

/* ---------- Supr / Retroceso ---------- */
document.addEventListener('keydown', async e=>{
  if(!(e.key==='Delete' || e.key==='Backspace') || !S.csel || !vistaCandidatos() || escribiendo() || document.querySelector('.velo')) return;
  const info=selInfo(); if(!info) return;
  e.preventDefault();
  const cambios=[]; info.rows.forEach(r=>info.cols.forEach(c=>{ if(!SOLO_LECTURA.includes(c.clave) && val(r,c)!=='') cambios.push({ id:r.id, clave:c.clave, valor:null }); }));
  if(!cambios.length) return;
  if(cambios.length>1 && !confirm(`¿Borrar el contenido de ${cambios.length} celdas? Puedes deshacerlo con Ctrl+Z.`)) return;
  const n=await aplicarCeldas(cambios, 'borrado');
  if(n) toast(`${n} celda(s) borradas. Ctrl+Z para deshacer.`,'ok');
});

/* ---------- Ctrl+Z ---------- */
document.addEventListener('keydown', async e=>{
  if(!(e.ctrlKey||e.metaKey) || e.key.toLowerCase()!=='z' || e.shiftKey || !vistaCandidatos() || escribiendo() || document.querySelector('.velo')) return;
  const op=DESHACER.pop(); if(!op){ toast('No hay nada que deshacer.'); return; }
  e.preventDefault();
  const vigentes=op.antes.filter(x=>S.rows.some(r=>r.id===x.id));
  const n=await aplicarCeldas(vigentes, 'deshacer', false);
  if(n) toast(`Se deshizo el último ${op.etiqueta} (${n} celdas).`,'ok');
  else if(n===false) DESHACER.push(op);
});

/* ---------- Llenar varias celdas de una columna con el mismo valor ---------- */
let llenarClave = null;
window.actualizarLlenar = function(info){
  const box = $('#sel-llenar');
  if(!info || info.cols.length!==1 || !vistaCandidatos()){ box.innerHTML=''; llenarClave=null; return; }
  const c = info.cols[0], n = info.rows.length;
  if(SOLO_LECTURA.includes(c.clave)){ box.innerHTML='<span style="font-size:12px;color:#888">Columna de solo lectura</span>'; llenarClave=null; return; }
  const clave = c.clave;
  if(llenarClave === clave && box.querySelector('[data-llenar]')){ box.querySelector('#llenar-n').textContent = n; return; }
  llenarClave = clave;
  let campo;
  if(c.tipo==='lista') campo = `<select data-llenar aria-label="Valor para llenar"><option value="">(dejar vacío)</option>${(S.opts[c.clave]||[]).map(o=>`<option>${esc(o.valor)}</option>`).join('')}</select>`;
  else { const tp = c.tipo==='numero'?'number':c.tipo==='fecha'?'date':'text';
    campo = `<input data-llenar type="${tp}" placeholder="Valor para ${esc(c.etiqueta)}" aria-label="Valor para llenar">`; }
  box.innerHTML = `<b style="font-size:12px">Llenar ${esc(c.etiqueta)}:</b>${campo}<button class="btn chico primario" id="b-llenar" title="Ctrl+Enter">Llenar <span id="llenar-n">${n}</span> celdas</button>`;
  const inp = box.querySelector('[data-llenar]');
  inp.onkeydown = e => { if(e.key==='Enter'){ e.preventDefault(); llenar(); } if(e.key==='Escape'){ inp.blur(); } };
  box.querySelector('#b-llenar').onclick = llenar;
};
async function llenar(){
  const info = selInfo(); if(!info || info.cols.length!==1) return;
  const c = info.cols[0], inp = $('#sel-llenar [data-llenar]'); if(!inp) return;
  const x = convertir(c, inp.value);
  if(!x.ok){ toast(`"${inp.value}" no es un valor válido para ${c.etiqueta}.`,'error'); return; }
  const cambios = info.rows.map(r=>({ id:r.id, clave:c.clave, valor:x.v }));
  const texto = x.v===null ? 'vaciar' : `llenar con "${x.v}"`;
  if(cambios.length>1 && !confirm(`¿${texto[0].toUpperCase()+texto.slice(1)} ${cambios.length} celda(s) de ${c.etiqueta}? Puedes deshacerlo con Ctrl+Z.`)) return;
  const n = await aplicarCeldas(cambios, 'llenado');
  if(n){ inp.value=''; toast(`${n} celda(s) de ${c.etiqueta} actualizadas. Ctrl+Z para deshacer.`,'ok'); }
}
