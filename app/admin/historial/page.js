'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabaseClient';

const PAGE_SIZE = 1000;

const STATUS_LABEL = {
  sin_verificar: 'Sin verificar',
  pendiente: 'Pendiente',
  confirmada: 'Confirmada',
  cancelada: 'Cancelada',
  rechazada: 'Rechazada',
  no_asistio: 'No asistió',
};

const CATEGORY_LABEL = {
  dano: 'Daño',
  faltante: 'Faltante',
  limpieza: 'Limpieza / desorden',
  ruido: 'Ruido / convivencia',
  orden: 'Uso indebido',
  otro: 'Otra',
};

const ROOM_TYPE_LABEL = { cubiculo: 'Cubículo', aula: 'Aula', auditorio: 'Auditorio' };

function pad2(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  return parts; // YYYY-MM-DD
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00-05:00`);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function fmtTime(t) {
  return (t || '').slice(0, 5);
}

function fmtDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-CO', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function fmtHourOnly(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-CO', {
    timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

// Trae todas las filas de una consulta, de a 1000, para no perder datos
// cuando el rango de fechas es largo.
async function fetchAll(buildQuery) {
  const all = [];
  for (let from = 0; from < 50000; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return all;
}

const inputStyle = { padding: 8, border: '1px solid #DBDCCF', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' };
const labelStyle = { display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 };
const btnPrimary = {
  padding: '9px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6, border: '1px solid #0B6E4F',
  background: '#0B6E4F', color: '#fff', cursor: 'pointer',
};
const btnGhost = {
  padding: '9px 16px', fontSize: 13, borderRadius: 6, border: '1px solid #DBDCCF', background: '#fff', cursor: 'pointer',
};

export default function Historial() {
  const [session, setSession] = useState(undefined);
  const router = useRouter();

  const [kind, setKind] = useState('espacio'); // 'espacio' | 'instrumento'
  const [rooms, setRooms] = useState([]);
  const [instruments, setInstruments] = useState([]);
  const [itemId, setItemId] = useState(''); // '' = todos
  const [from, setFrom] = useState(addDays(todayStr(), -30));
  const [to, setTo] = useState(todayStr());
  const [onlyWithIncidents, setOnlyWithIncidents] = useState(false);
  const [showAllStatuses, setShowAllStatuses] = useState(false);

  const [rows, setRows] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  // Formulario de novedad (una fila a la vez)
  const [openRowId, setOpenRowId] = useState(null);
  const [incCategory, setIncCategory] = useState('otro');
  const [incText, setIncText] = useState('');
  const [incSaving, setIncSaving] = useState(false);
  const [incError, setIncError] = useState(null);
  const [resolvingId, setResolvingId] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session === null) router.push('/admin/login');
  }, [session, router]);

  useEffect(() => {
    if (!session) return;
    supabase.from('rooms').select('id, code, name, type').order('name').then(({ data }) => setRooms(data || []));
    supabase.from('instruments').select('id, name, inventory_number').order('name').then(({ data }) => setInstruments(data || []));
  }, [session]);

  const load = useCallback(async () => {
    if (!session) return;
    if (!from || !to || to < from) {
      setError('La fecha final debe ser igual o posterior a la inicial.');
      return;
    }
    setLoading(true);
    setError(null);
    setOpenRowId(null);
    try {
      let useRows;
      if (kind === 'espacio') {
        const data = await fetchAll(() => {
          let q = supabase
            .from('reservations')
            .select('id, room_id, date, start_time, end_time, status, clase, notes, checked_in_at, returned_at, cancel_reason, rooms ( name, type ), app_users ( name, email )')
            .gte('date', from)
            .lte('date', to)
            .order('date', { ascending: false })
            .order('start_time', { ascending: false });
          if (itemId) q = q.eq('room_id', itemId);
          return q;
        });
        useRows = data
          .filter((r) => !(r.notes && r.notes.startsWith('Bloqueado por administrador')))
          .map((r) => ({
            id: r.id,
            itemId: r.room_id,
            itemName: r.rooms?.name || '—',
            itemType: ROOM_TYPE_LABEL[r.rooms?.type] || '',
            date: r.date,
            start: fmtTime(r.start_time),
            end: fmtTime(r.end_time),
            status: r.status,
            userName: r.app_users?.name || '—',
            userEmail: r.app_users?.email || '',
            checkedIn: r.checked_in_at,
            returned: r.returned_at,
            detail: r.clase || r.cancel_reason || '',
          }));
      } else {
        const data = await fetchAll(() => {
          let q = supabase
            .from('instrument_reservations')
            .select('id, instrument_id, date, start_time, end_time, status, checked_in_at, returned_at, instruments ( name, inventory_number ), app_users ( name, email )')
            .gte('date', from)
            .lte('date', to)
            .order('date', { ascending: false })
            .order('start_time', { ascending: false });
          if (itemId) q = q.eq('instrument_id', itemId);
          return q;
        });
        useRows = data.map((r) => ({
          id: r.id,
          itemId: r.instrument_id,
          itemName: r.instruments?.name || '—',
          itemType: r.instruments?.inventory_number ? `Inv. ${r.instruments.inventory_number}` : '',
          date: r.date,
          start: fmtTime(r.start_time),
          end: fmtTime(r.end_time),
          status: r.status,
          userName: r.app_users?.name || '—',
          userEmail: r.app_users?.email || '',
          checkedIn: r.checked_in_at,
          returned: r.returned_at,
          detail: '',
        }));
      }

      const incData = await fetchAll(() => {
        let q = supabase
          .from('usage_incidents')
          .select('id, kind, room_id, instrument_id, reservation_id, instrument_reservation_id, use_date, category, description, status, resolution_note, resolved_at, created_at')
          .eq('kind', kind)
          .gte('use_date', from)
          .lte('use_date', to)
          .order('created_at', { ascending: true });
        if (itemId) q = q.eq(kind === 'espacio' ? 'room_id' : 'instrument_id', itemId);
        return q;
      });

      setRows(useRows);
      setIncidents(incData);
      setLoadedOnce(true);
    } catch (err) {
      console.error('[historial] error cargando:', err);
      const msg = String(err?.message || err);
      if (/usage_incidents/i.test(msg) && /(does not exist|schema cache|relation)/i.test(msg)) {
        setError('Falta crear la tabla de novedades en Supabase. Ejecuta el archivo 06_novedades.sql en el SQL Editor y vuelve a intentar.');
      } else {
        setError(`No se pudo cargar el historial: ${msg}`);
      }
    } finally {
      setLoading(false);
    }
  }, [session, kind, itemId, from, to]);

  useEffect(() => {
    if (session) load();
  }, [session, load]);

  function incidentsOf(row) {
    const key = kind === 'espacio' ? 'reservation_id' : 'instrument_reservation_id';
    return incidents.filter((i) => i[key] === row.id);
  }

  function changeKind(next) {
    if (next === kind) return;
    setKind(next);
    setItemId('');
    setRows([]);
    setIncidents([]);
    setLoadedOnce(false);
  }

  function openIncidentForm(row) {
    setOpenRowId(row.id);
    setIncCategory('otro');
    setIncText('');
    setIncError(null);
  }

  async function saveIncident(row) {
    if (!incText.trim()) {
      setIncError('Describe la novedad antes de guardarla.');
      return;
    }
    setIncSaving(true);
    setIncError(null);
    const payload = {
      kind,
      room_id: kind === 'espacio' ? row.itemId : null,
      instrument_id: kind === 'instrumento' ? row.itemId : null,
      reservation_id: kind === 'espacio' ? row.id : null,
      instrument_reservation_id: kind === 'instrumento' ? row.id : null,
      use_date: row.date,
      category: incCategory,
      description: incText.trim(),
      created_by: session?.user?.id || null,
    };
    const { error: insErr } = await supabase.from('usage_incidents').insert(payload);
    setIncSaving(false);
    if (insErr) {
      setIncError(`No se pudo guardar la novedad: ${insErr.message}`);
      return;
    }
    setOpenRowId(null);
    await load();
  }

  async function resolveIncident(inc) {
    const note = window.prompt('Nota de cierre (opcional): ¿qué se hizo para resolverla?', '');
    if (note === null) return;
    setResolvingId(inc.id);
    const { error: upErr } = await supabase
      .from('usage_incidents')
      .update({ status: 'resuelta', resolution_note: note.trim() || null, resolved_at: new Date().toISOString() })
      .eq('id', inc.id);
    setResolvingId(null);
    if (upErr) {
      setError(`No se pudo marcar como resuelta: ${upErr.message}`);
      return;
    }
    await load();
  }

  async function reopenIncident(inc) {
    setResolvingId(inc.id);
    const { error: upErr } = await supabase
      .from('usage_incidents')
      .update({ status: 'abierta', resolution_note: null, resolved_at: null })
      .eq('id', inc.id);
    setResolvingId(null);
    if (upErr) {
      setError(`No se pudo reabrir la novedad: ${upErr.message}`);
      return;
    }
    await load();
  }

  // Por defecto no se muestran reservas sin verificar / rechazadas / canceladas,
  // porque no son "uso" real. Se pueden activar con la casilla.
  const visibleRows = rows.filter((r) => {
    if (!showAllStatuses && ['sin_verificar', 'rechazada', 'cancelada', 'pendiente'].includes(r.status)) return false;
    if (onlyWithIncidents && incidentsOf(r).length === 0) return false;
    return true;
  });

  const openIncidentsCount = incidents.filter((i) => i.status === 'abierta').length;

  async function handleDownload() {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const itemLabel = kind === 'espacio' ? 'Espacio' : 'Instrumento';
      const header = [
        'Fecha', 'Hora inicio', 'Hora fin', itemLabel, kind === 'espacio' ? 'Tipo' : 'N.º inventario',
        'Usuario', 'Correo', 'Estado', 'Asistió / retiró', 'Hora de entrada', 'Hora de devolución',
        'Clase / motivo', 'Novedades (n.º)', 'Novedades abiertas', 'Detalle de novedades',
      ];
      const body = visibleRows.map((r) => {
        const inc = incidentsOf(r);
        return [
          r.date, r.start, r.end, r.itemName, r.itemType,
          r.userName, r.userEmail, STATUS_LABEL[r.status] || r.status,
          r.checkedIn ? 'Sí' : 'No', fmtHourOnly(r.checkedIn), fmtHourOnly(r.returned),
          r.detail, inc.length, inc.filter((i) => i.status === 'abierta').length,
          inc.map((i) => `[${CATEGORY_LABEL[i.category] || i.category} · ${i.status}] ${i.description}`).join(' | '),
        ];
      });
      const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
      ws['!cols'] = [12, 11, 9, 28, 16, 26, 28, 14, 14, 14, 16, 26, 12, 12, 60].map((w) => ({ wch: w }));

      const rowById = new Map(rows.map((r) => [r.id, r]));
      const incKey = kind === 'espacio' ? 'reservation_id' : 'instrument_reservation_id';
      const incHeader = [
        'Fecha de uso', itemLabel, 'Usuario del uso', 'Categoría', 'Descripción', 'Estado',
        'Reportada el', 'Resuelta el', 'Nota de cierre',
      ];
      const incBody = incidents.map((i) => {
        const r = rowById.get(i[incKey]);
        return [
          i.use_date, r?.itemName || '', r?.userName || '', CATEGORY_LABEL[i.category] || i.category,
          i.description, i.status === 'abierta' ? 'Abierta' : 'Resuelta',
          fmtDateTime(i.created_at), fmtDateTime(i.resolved_at), i.resolution_note || '',
        ];
      });
      const wsInc = XLSX.utils.aoa_to_sheet([incHeader, ...incBody]);
      wsInc['!cols'] = [12, 28, 26, 18, 60, 11, 18, 18, 36].map((w) => ({ wch: w }));

      const itemName = itemId
        ? (kind === 'espacio' ? rooms.find((r) => r.id === itemId)?.name : instruments.find((i) => i.id === itemId)?.name) || 'seleccion'
        : 'todos';
      const safe = String(itemName).replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ_-]+/g, '_').slice(0, 40);

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Historial de uso');
      XLSX.utils.book_append_sheet(wb, wsInc, 'Novedades');
      XLSX.writeFile(wb, `historial_${kind === 'espacio' ? 'espacios' : 'instrumentos'}_${safe}_${from}_a_${to}.xlsx`);
    } catch (err) {
      console.error('[historial] error exportando:', err);
      setError(`No se pudo generar el Excel: ${err?.message || err}`);
    } finally {
      setExporting(false);
    }
  }

  if (session === undefined) {
    return <main style={{ padding: 40, textAlign: 'center', color: '#5B6B60' }}>Cargando…</main>;
  }
  if (!session) return null;

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px' }}>
      <div style={{ marginBottom: 20 }}>
        <a href="/admin" style={{ fontSize: 13, color: '#5B6B60', textDecoration: 'none' }}>← Volver al panel</a>
        <h1 style={{ fontFamily: 'Georgia, serif', fontSize: 22, margin: '8px 0 0' }}>Historial de uso y novedades</h1>
        <p style={{ color: '#5B6B60', fontSize: 13, margin: '4px 0 0' }}>
          Consulta cuándo y quién usó cada espacio o instrumento, registra novedades (daños, faltantes, desorden) y descarga todo en Excel.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['espacio', 'instrumento'].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => changeKind(k)}
            style={{
              padding: '8px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
              border: kind === k ? '1px solid #0B6E4F' : '1px solid #DBDCCF',
              background: kind === k ? '#0B6E4F' : '#fff', color: kind === k ? '#fff' : '#1E2A22',
            }}
          >
            {k === 'espacio' ? 'Espacios' : 'Instrumentos'}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ minWidth: 240 }}>
          <label style={labelStyle}>{kind === 'espacio' ? 'Espacio' : 'Instrumento'}</label>
          <select value={itemId} onChange={(e) => setItemId(e.target.value)} style={{ ...inputStyle, width: '100%' }}>
            <option value="">{kind === 'espacio' ? 'Todos los espacios' : 'Todos los instrumentos'}</option>
            {kind === 'espacio'
              ? rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)
              : instruments.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.inventory_number})</option>)}
          </select>
        </div>
        <div>
          <label style={labelStyle}>Desde</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={inputStyle} />
        </div>
        <div>
          <label style={labelStyle}>Hasta</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={inputStyle} />
        </div>
        <button type="button" onClick={handleDownload} disabled={exporting || loading || !loadedOnce} style={{ ...btnPrimary, opacity: exporting || loading || !loadedOnce ? 0.6 : 1 }}>
          {exporting ? 'Generando…' : 'Descargar Excel'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 14, fontSize: 13 }}>
        <label style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={onlyWithIncidents} onChange={(e) => setOnlyWithIncidents(e.target.checked)} /> Solo usos con novedades
        </label>
        <label style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={showAllStatuses} onChange={(e) => setShowAllStatuses(e.target.checked)} /> Incluir canceladas, pendientes y sin verificar
        </label>
      </div>

      {error && (
        <div style={{ background: '#F7E8E5', border: '1px solid #e6bdb6', color: '#A23E33', padding: 10, borderRadius: 6, marginBottom: 12, fontSize: 13 }}>
          {error}
        </div>
      )}

      {loading ? (
        <p style={{ color: '#5B6B60', fontSize: 13 }}>Cargando historial…</p>
      ) : loadedOnce && (
        <>
          <p style={{ fontSize: 13, color: '#5B6B60', margin: '0 0 10px' }}>
            {visibleRows.length} uso(s) · {incidents.length} novedad(es) en el rango, {openIncidentsCount} abierta(s)
          </p>
          <div style={{ overflowX: 'auto', border: '1px solid #DBDCCF', borderRadius: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#F5F4EC', textAlign: 'left' }}>
                  {['Fecha', 'Horario', kind === 'espacio' ? 'Espacio' : 'Instrumento', 'Usuario', 'Estado', 'Entrada', 'Novedades', ''].map((h) => (
                    <th key={h} style={{ padding: 8, fontSize: 12 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.length === 0 && (
                  <tr><td colSpan={8} style={{ padding: 16, textAlign: 'center', color: '#5B6B60' }}>No hay usos en este rango.</td></tr>
                )}
                {visibleRows.map((r) => {
                  const inc = incidentsOf(r);
                  const isOpen = openRowId === r.id;
                  return [
                    <tr key={r.id} style={{ borderTop: '1px solid #DBDCCF', verticalAlign: 'top' }}>
                      <td style={{ padding: 8, whiteSpace: 'nowrap' }}>{r.date}</td>
                      <td style={{ padding: 8, whiteSpace: 'nowrap' }}>{r.start}–{r.end}</td>
                      <td style={{ padding: 8 }}>{r.itemName}{r.itemType ? <span style={{ color: '#5B6B60', fontSize: 11 }}> · {r.itemType}</span> : null}</td>
                      <td style={{ padding: 8 }}>{r.userName}<div style={{ color: '#5B6B60', fontSize: 11 }}>{r.userEmail}</div></td>
                      <td style={{ padding: 8 }}>{STATUS_LABEL[r.status] || r.status}</td>
                      <td style={{ padding: 8, whiteSpace: 'nowrap' }}>{r.checkedIn ? fmtHourOnly(r.checkedIn) : '—'}</td>
                      <td style={{ padding: 8, minWidth: 220 }}>
                        {inc.length === 0 && <span style={{ color: '#5B6B60' }}>Sin novedades</span>}
                        {inc.map((i) => (
                          <div key={i.id} style={{ marginBottom: 6, padding: 6, borderRadius: 6, background: i.status === 'abierta' ? '#F7E8E5' : '#E6F1EA', fontSize: 12 }}>
                            <strong>{CATEGORY_LABEL[i.category] || i.category}</strong> · {i.status === 'abierta' ? 'Abierta' : 'Resuelta'}
                            <div>{i.description}</div>
                            {i.status === 'resuelta' && i.resolution_note && <div style={{ color: '#5B6B60' }}>Cierre: {i.resolution_note}</div>}
                            <button
                              type="button"
                              disabled={resolvingId === i.id}
                              onClick={() => (i.status === 'abierta' ? resolveIncident(i) : reopenIncident(i))}
                              style={{ marginTop: 4, padding: '3px 8px', fontSize: 11, borderRadius: 4, border: '1px solid #0B6E4F', background: '#fff', color: '#0B6E4F', cursor: 'pointer' }}
                            >
                              {i.status === 'abierta' ? 'Marcar resuelta' : 'Reabrir'}
                            </button>
                          </div>
                        ))}
                      </td>
                      <td style={{ padding: 8, whiteSpace: 'nowrap' }}>
                        <button type="button" onClick={() => (isOpen ? setOpenRowId(null) : openIncidentForm(r))} style={{ ...btnGhost, padding: '6px 10px', fontSize: 12 }}>
                          {isOpen ? 'Cerrar' : 'Reportar novedad'}
                        </button>
                      </td>
                    </tr>,
                    isOpen && (
                      <tr key={`${r.id}-form`} style={{ background: '#FAFAF5' }}>
                        <td colSpan={8} style={{ padding: 12 }}>
                          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                            <div>
                              <label style={labelStyle}>Tipo de novedad</label>
                              <select value={incCategory} onChange={(e) => setIncCategory(e.target.value)} style={inputStyle}>
                                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                              </select>
                            </div>
                            <div style={{ flex: 1, minWidth: 260 }}>
                              <label style={labelStyle}>¿Qué pasó?</label>
                              <textarea
                                value={incText}
                                onChange={(e) => setIncText(e.target.value)}
                                rows={2}
                                placeholder="Ej: Se encontró una cuerda rota en el piano / el atril no fue devuelto"
                                style={{ ...inputStyle, width: '100%', fontFamily: 'inherit' }}
                              />
                            </div>
                            <div style={{ alignSelf: 'flex-end', display: 'flex', gap: 8 }}>
                              <button type="button" disabled={incSaving} onClick={() => saveIncident(r)} style={{ ...btnPrimary, opacity: incSaving ? 0.7 : 1 }}>
                                {incSaving ? 'Guardando…' : 'Guardar novedad'}
                              </button>
                            </div>
                          </div>
                          {incError && <div style={{ color: '#A23E33', fontSize: 12, marginTop: 8 }}>{incError}</div>}
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}
