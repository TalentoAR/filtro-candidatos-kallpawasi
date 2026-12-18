/**
 * Conector Google Sheets → Supabase · Filtro de candidatos Planta Kallpawasi
 *
 * Revisa cada 15 minutos las pestañas cuyo nombre contiene "Planta", "Campaña" o "Kallpawasi"
 * y envía a la base SOLO los postulantes nuevos (llegados después de instalar el conector).
 * En Supabase cada postulante se cruza por DNI, correo y celular contra la base y el Funnel
 * (Contratado / No Contratado) antes de entrar.
 *
 * Instalación (una sola vez):
 *   1. En el Google Sheets "LEADS AR - POSTULANTES": Extensiones > Apps Script.
 *   2. Pega este archivo completo en Code.gs y guarda.
 *   3. Escribe el token de ingesta en INGEST_TOKEN (te lo entrega quien administra la app).
 *   4. Elige la función "instalar" y pulsa Ejecutar. Acepta los permisos.
 *
 * Versión 2 (18/12/2026): ya no depende del número de fila. Cada pestaña se revisa por la
 * fecha (created_time) del último postulante enviado, así que un dato suelto debajo de la
 * tabla o un reordenamiento ya no hace que se salten postulantes.
 */

const SUPABASE_URL = 'https://dkllnvokzissuteazlzr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_WVm8K8I6kfFf-Z9DmmVTJQ_TVaL2cLd';
const INGEST_TOKEN = 'PEGAR_AQUI_EL_TOKEN';
const PALABRAS_CLAVE = ['PLANTA', 'CAMPANA', 'KALLPAWASI'];
const MINUTOS = 15;

function normalizar_(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}
function esPestanaObjetivo_(nombre) {
  const n = normalizar_(nombre);
  return PALABRAS_CLAVE.some(function (k) { return n.indexOf(k) >= 0; });
}

/** Ejecutar una vez (o después de pegar una versión nueva). Conserva la fecha de inicio original. */
function instalar() {
  if (INGEST_TOKEN === 'PEGAR_AQUI_EL_TOKEN') throw new Error('Primero pega el token en INGEST_TOKEN.');
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('DESDE')) props.setProperty('DESDE', new Date().toISOString());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(MINUTOS).create();
  Logger.log('Conector activo. Postulantes desde ' + new Date(props.getProperty('DESDE')).toLocaleString());
  sincronizar();
}

/** Opcional: vuelve a revisar todas las pestañas desde una fecha (los ya cargados se ignoran solos).
 *  Ejemplo: recuperarDesde('2026-12-11T11:30:00-05:00') */
function recuperarDesde(fechaTexto) {
  const f = new Date(fechaTexto);
  if (isNaN(f)) throw new Error('Fecha inválida. Usa el formato 2026-12-11T11:30:00-05:00');
  const props = PropertiesService.getScriptProperties();
  SpreadsheetApp.getActive().getSheets().forEach(function (sh) {
    if (esPestanaObjetivo_(sh.getName())) props.setProperty('MARCA_' + sh.getSheetId(), f.toISOString());
  });
  sincronizar();
}

/** Detener la sincronización automática. */
function desinstalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Sincronización detenida.');
}

function mapearColumnas_(cab) {
  const h = cab.map(function (x) { return normalizar_(x).toLowerCase(); });
  const buscar = function (fn) { for (var i = 0; i < h.length; i++) if (fn(h[i])) return i; return -1; };
  return {
    id: buscar(function (x) { return x === 'id'; }),
    fecha: buscar(function (x) { return x === 'created_time'; }),
    posicion: buscar(function (x) { return x.indexOf('posicion') >= 0 || x.indexOf('puesto') >= 0; }),
    campana: buscar(function (x) { return x.indexOf('campana') >= 0 && x.indexOf('campaign') < 0; }),
    horarios: buscar(function (x) { return x.indexOf('rotativ') >= 0 || x.indexOf('horario') >= 0; }),
    experiencia: buscar(function (x) { return x.indexOf('experiencia') >= 0; }),
    ate: buscar(function (x) { return /(_|\s)ate(\W|_|$)/.test(x) || x.indexOf('santa_anita') >= 0; }),
    distrito: buscar(function (x) { return x.indexOf('distrito') >= 0 && !/(_|\s)ate(\W|_|$)/.test(x); }),
    expectativa: buscar(function (x) { return x.indexOf('expectativa') >= 0 || x.indexOf('salari') >= 0; }),
    nombre: buscar(function (x) { return x === 'full name' || x === 'full_name' || x.indexOf('nombre') >= 0; }),
    celular: buscar(function (x) { return x.indexOf('phone') >= 0 || x.indexOf('celular') >= 0 || x.indexOf('telefono') >= 0; }),
    dni: buscar(function (x) { return x === 'dni' || x.indexOf('dni') >= 0 || x.indexOf('documento') >= 0; }),
    correo: buscar(function (x) { return x.indexOf('correo') >= 0 || x === 'email'; })
  };
}

function partirNombre_(full) {
  const t = String(full || '').trim().replace(/\s+/g, ' ').toUpperCase().split(' ').filter(String);
  if (t.length >= 4) return { nombre: t.slice(0, t.length - 2).join(' '), pat: t[t.length - 2], mat: t[t.length - 1] };
  if (t.length === 3) return { nombre: t[0], pat: t[1], mat: t[2] };
  if (t.length === 2) return { nombre: t[0], pat: t[1], mat: '' };
  return { nombre: t[0] || '', pat: '', mat: '' };
}

function limpiarPosicion_(v) {
  const s = String(v || '').replace(/_/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '';
}

function sincronizar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const desde = props.getProperty('DESDE') || new Date().toISOString();
    const pendientes = [];
    const marcas = {};

    SpreadsheetApp.getActive().getSheets().forEach(function (sh) {
      if (!esPestanaObjetivo_(sh.getName())) return;
      const ultima = sh.getLastRow();
      if (ultima < 2) return;
      const ncol = sh.getLastColumn();
      const cab = sh.getRange(1, 1, 1, ncol).getValues()[0];
      const m = mapearColumnas_(cab);
      if (m.fecha < 0) return;                                        // pestaña sin created_time: no es de Leads
      const clave = 'MARCA_' + sh.getSheetId();
      const marca = new Date(props.getProperty(clave) || desde);
      // 1) Se lee solo la columna de fecha para ubicar los postulantes nuevos, estén en la fila que estén
      const fechas = sh.getRange(2, m.fecha + 1, ultima - 1, 1).getValues();
      const nuevas = []; var maxF = marca;
      fechas.forEach(function (r, i) {
        const f = r[0] instanceof Date ? r[0] : new Date(String(r[0] || ''));
        if (!isNaN(f) && f > marca) { nuevas.push(i + 2); if (f > maxF) maxF = f; }
      });
      if (!nuevas.length) return;
      // 2) Se leen solo esas filas
      const ini = nuevas[0], fin = nuevas[nuevas.length - 1];
      const bloque = sh.getRange(ini, 1, fin - ini + 1, ncol).getValues();
      const get = function (f, i) { return i >= 0 ? String(f[i] === null ? '' : f[i]).trim() : ''; };
      nuevas.forEach(function (nfila) {
        const f = bloque[nfila - ini];
        const unido = f.join(' ').toLowerCase();
        if (unido.indexOf('<test lead') >= 0 || unido.indexOf('test@meta.com') >= 0) return; // leads de prueba de Meta
        const fechaTxt = get(f, m.fecha); const fecha = f[m.fecha] instanceof Date ? f[m.fecha] : new Date(fechaTxt);
        const n = partirNombre_(get(f, m.nombre));
        pendientes.push({
          lead_id: get(f, m.id) || null,
          fecha: !isNaN(fecha) ? fecha.toISOString() : null,
          pestana: sh.getName(),
          dni: get(f, m.dni),
          nombre: n.nombre, apellido_paterno: n.pat, apellido_materno: n.mat,
          celular: get(f, m.celular).replace(/^p:/, ''),
          correo: get(f, m.correo).toLowerCase(),
          distrito: get(f, m.distrito),
          posicion: limpiarPosicion_(get(f, m.posicion)),
          disp_campana: get(f, m.campana),
          disp_horarios: get(f, m.horarios),
          experiencia: get(f, m.experiencia),
          disp_ate: get(f, m.ate),
          expectativa_salarial: get(f, m.expectativa)
        });
      });
      marcas[clave] = maxF.toISOString();
    });

    for (var i = 0; i < pendientes.length; i += 200) {
      const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/ingestar_leads', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
        payload: JSON.stringify({ p_token: INGEST_TOKEN, p_leads: pendientes.slice(i, i + 200) })
      });
      if (res.getResponseCode() >= 300) throw new Error('Supabase respondió ' + res.getResponseCode() + ': ' + res.getContentText());
      Logger.log(res.getContentText());
    }
    Object.keys(marcas).forEach(function (k) { props.setProperty(k, marcas[k]); });
    if (!pendientes.length) Logger.log('Sin postulantes nuevos.');
  } finally {
    lock.releaseLock();
  }
}
