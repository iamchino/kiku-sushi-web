/**
 * Cuándo se ofrecen el Kiku Libre y el Omakase. Se maneja desde el dashboard,
 * en Configuración → Reservas, un recuadro por experiencia (columnas libre_* y
 * omakase_* de `reservas_config`, fila id = 1):
 *
 *   <exp>_dias           días de la semana (0 = domingo … 6 = sábado)
 *   <exp>_slots          turnos en los que se reserva; vacío = todos los de noche
 *   <exp>_horario_texto  el renglón de horario de la página de la experiencia
 *                        (en el Omakase es opcional: vacío = no se muestra)
 *
 * Si la base no responde, o todavía no tiene esas columnas, la web muestra lo
 * de siempre: Kiku Libre miércoles y jueves, Omakase viernes y sábado, en
 * cualquier turno de noche. La base valida lo mismo al reservar
 * (kiku_experiencia_en_dia, kiku_libre_turnos y kiku_omakase_turnos).
 */

export interface ExperienciaHorario {
  dias: number[];
  slots: string[];
  texto: string;
}
/** Nombre anterior del tipo; se mantiene para no tocar lo que ya lo usa. */
export type LibreHorario = ExperienciaHorario;

export const LIBRE_HORARIO_FALLBACK: ExperienciaHorario = {
  dias: [3, 4],
  slots: [],
  texto: "De 20:00 a 23:40 hs (cierra la barra de sushi)",
};

export const OMAKASE_HORARIO_FALLBACK: ExperienciaHorario = {
  dias: [5, 6],
  slots: [],
  texto: "",
};

const ES_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Fila de reservas_config (o null) → horario de la experiencia, con respaldo campo por campo. */
const parseHorario = (
  row: Record<string, unknown> | null | undefined,
  prefijo: "libre" | "omakase",
  respaldo: ExperienciaHorario,
): ExperienciaHorario => {
  if (!row) return { ...respaldo, dias: [...respaldo.dias], slots: [...respaldo.slots] };
  const crudoDias = row[`${prefijo}_dias`];
  const crudoSlots = row[`${prefijo}_slots`];
  const crudoTexto = row[`${prefijo}_horario_texto`];
  const dias = Array.isArray(crudoDias)
    ? [...new Set(crudoDias.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  const slots = Array.isArray(crudoSlots)
    ? [...new Set(crudoSlots.map(String).filter((s) => ES_HHMM.test(s)))].sort()
    : [];
  const texto = typeof crudoTexto === "string" && crudoTexto.trim() ? crudoTexto.trim() : respaldo.texto;
  return { dias: dias.length ? dias : [...respaldo.dias], slots, texto };
};

export const parseLibreHorario = (row: Record<string, unknown> | null | undefined): ExperienciaHorario =>
  parseHorario(row, "libre", LIBRE_HORARIO_FALLBACK);

export const parseOmakaseHorario = (row: Record<string, unknown> | null | undefined): ExperienciaHorario =>
  parseHorario(row, "omakase", OMAKASE_HORARIO_FALLBACK);

/**
 * De los horarios que se ofrecen un día, los que valen para la experiencia
 * (Kiku Libre u Omakase): solo turnos de noche (nunca los de mediodía) y, si en
 * el dashboard se eligieron turnos puntuales, solo esos. Si los elegidos ya no
 * existen entre los de noche, vale cualquiera de noche (la misma regla que la
 * base).
 */
export const turnosDeExperiencia = (
  horariosDelDia: readonly string[],
  turnosMediodia: readonly string[],
  slotsElegidos: readonly string[],
): string[] => {
  const noche = horariosDelDia.filter((t) => !turnosMediodia.includes(t));
  const elegidos = noche.filter((t) => slotsElegidos.includes(t));
  return elegidos.length ? elegidos : noche;
};

/**
 * Días en que se puede reservar la experiencia: los del dashboard que además
 * tienen turno noche. Si ninguno lo tiene (config a medias), se muestran los
 * del dashboard tal cual.
 */
export const diasDeExperiencia = (dias: readonly number[], diasConNoche: readonly number[]): number[] => {
  if (!diasConNoche.length) return [...dias];
  const validos = dias.filter((d) => diasConNoche.includes(d));
  return validos.length ? validos : [...dias];
};

/**
 * El renglón de la página del Omakase, debajo del precio: los días, el tope de
 * la barra y, si el dashboard cargó uno, el horario.
 * (`diasEnPalabras` = rangoDiasLargo(dias, true): "Viernes y sábado".)
 */
export const renglonOmakase = (diasEnPalabras: string, texto: string): string =>
  `${diasEnPalabras} · Hasta 6 personas por reserva${texto ? ` · ${texto}` : ""}`;
