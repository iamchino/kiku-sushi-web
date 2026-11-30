/**
 * Cuándo se ofrece el Kiku Libre. Se maneja desde el dashboard, en
 * Configuración → Reservas → «Kiku Libre» (columnas libre_* de
 * `reservas_config`, fila id = 1):
 *
 *   libre_dias           días de la semana (0 = domingo … 6 = sábado)
 *   libre_slots          turnos en los que se reserva; vacío = todos los de noche
 *   libre_horario_texto  el renglón de horario de /sushi-libre
 *
 * Si la base no responde, o todavía no tiene esas columnas, la web muestra lo
 * de siempre: miércoles y jueves, cualquier turno de noche. La base valida lo
 * mismo al reservar (kiku_experiencia_en_dia y kiku_libre_turnos).
 */

export interface LibreHorario {
  dias: number[];
  slots: string[];
  texto: string;
}

export const LIBRE_HORARIO_FALLBACK: LibreHorario = {
  dias: [3, 4],
  slots: [],
  texto: "De 20:00 a 23:40 hs (cierra la barra de sushi)",
};

const ES_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Fila de reservas_config (o null) → horario del Kiku Libre, con respaldo campo por campo. */
export const parseLibreHorario = (row: Record<string, unknown> | null | undefined): LibreHorario => {
  if (!row) return { ...LIBRE_HORARIO_FALLBACK, dias: [...LIBRE_HORARIO_FALLBACK.dias] };
  const dias = Array.isArray(row.libre_dias)
    ? [...new Set(row.libre_dias.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  const slots = Array.isArray(row.libre_slots)
    ? [...new Set(row.libre_slots.map(String).filter((s) => ES_HHMM.test(s)))].sort()
    : [];
  const texto = typeof row.libre_horario_texto === "string" && row.libre_horario_texto.trim()
    ? row.libre_horario_texto.trim()
    : LIBRE_HORARIO_FALLBACK.texto;
  return { dias: dias.length ? dias : [...LIBRE_HORARIO_FALLBACK.dias], slots, texto };
};

/**
 * De los horarios que se ofrecen un día, los que valen para el Kiku Libre:
 * solo turnos de noche (nunca los de mediodía) y, si en el dashboard se
 * eligieron turnos puntuales, solo esos. Si los elegidos ya no existen entre
 * los de noche, vale cualquiera de noche (la misma regla que la base).
 */
export const turnosDeKikuLibre = (
  horariosDelDia: readonly string[],
  turnosMediodia: readonly string[],
  libreSlots: readonly string[],
): string[] => {
  const noche = horariosDelDia.filter((t) => !turnosMediodia.includes(t));
  const elegidos = noche.filter((t) => libreSlots.includes(t));
  return elegidos.length ? elegidos : noche;
};

/**
 * Días en que se puede reservar el Kiku Libre: los del dashboard que además
 * tienen turno noche. Si ninguno lo tiene (config a medias), se muestran los
 * del dashboard tal cual.
 */
export const diasDeKikuLibre = (libreDias: readonly number[], diasConNoche: readonly number[]): number[] => {
  if (!diasConNoche.length) return [...libreDias];
  const validos = libreDias.filter((d) => diasConNoche.includes(d));
  return validos.length ? validos : [...libreDias];
};
