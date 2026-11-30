import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
import {
  LIBRE_HORARIO_FALLBACK, OMAKASE_HORARIO_FALLBACK, diasDeExperiencia, parseLibreHorario, parseOmakaseHorario,
  renglonOmakase, turnosDeExperiencia,
} from "@/lib/experienciasHorario";
import { rangoDiasLargo } from "@/lib/diasAbiertos";

/**
 * Horario del Kiku Libre y del Omakase (reservas_config.libre_* y omakase_*),
 * cargado en el dashboard. Lo importante: si la base no trae el dato, la web
 * sigue como siempre (Kiku Libre miércoles y jueves, Omakase viernes y sábado,
 * turnos de noche), y la regla de los turnos es la misma que valida la base al
 * reservar.
 */

describe("parseLibreHorario", () => {
  it("sin fila (la base no responde o no tiene las columnas) queda lo de siempre", () => {
    expect(parseLibreHorario(null)).toEqual({ dias: [3, 4], slots: [], texto: "De 20:00 a 23:40 hs (cierra la barra de sushi)" });
    expect(parseLibreHorario(undefined)).toEqual(LIBRE_HORARIO_FALLBACK);
  });
  it("toma lo que cargó el dashboard", () => {
    expect(parseLibreHorario({ libre_dias: [5, 2], libre_slots: ["20:30", "20:00"], libre_horario_texto: " De 20:00 a 23:00 hs " }))
      .toEqual({ dias: [2, 5], slots: ["20:00", "20:30"], texto: "De 20:00 a 23:00 hs" });
  });
  it("cada dato roto cae a su respaldo sin arrastrar a los demás", () => {
    expect(parseLibreHorario({ libre_dias: [], libre_slots: null, libre_horario_texto: "" })).toEqual(LIBRE_HORARIO_FALLBACK);
    expect(parseLibreHorario({ libre_dias: [9, "x", 4], libre_slots: ["25:00", "21:00", "21:00"], libre_horario_texto: "Hasta las 23" }))
      .toEqual({ dias: [4], slots: ["21:00"], texto: "Hasta las 23" });
  });
  it("no devuelve el mismo arreglo del respaldo (que nadie lo modifique sin querer)", () => {
    expect(parseLibreHorario(null).dias).not.toBe(LIBRE_HORARIO_FALLBACK.dias);
  });
});

describe("parseOmakaseHorario", () => {
  it("sin fila (la base no responde o no tiene el SQL 66) queda viernes y sábado, sin renglón de horario", () => {
    expect(parseOmakaseHorario(null)).toEqual({ dias: [5, 6], slots: [], texto: "" });
    expect(parseOmakaseHorario(undefined)).toEqual(OMAKASE_HORARIO_FALLBACK);
  });
  it("toma lo que cargó el dashboard", () => {
    expect(parseOmakaseHorario({ omakase_dias: [6, 4, 5], omakase_slots: ["21:00"], omakase_horario_texto: " Único turno: 21:00 hs " }))
      .toEqual({ dias: [4, 5, 6], slots: ["21:00"], texto: "Único turno: 21:00 hs" });
  });
  it("cada dato roto cae a su respaldo; el renglón de horario vacío es válido (no se muestra)", () => {
    expect(parseOmakaseHorario({ omakase_dias: [], omakase_slots: null, omakase_horario_texto: "" })).toEqual(OMAKASE_HORARIO_FALLBACK);
    expect(parseOmakaseHorario({ omakase_dias: [7, 5], omakase_slots: ["9:00", "20:30"], omakase_horario_texto: null }))
      .toEqual({ dias: [5], slots: ["20:30"], texto: "" });
  });
  it("no mezcla los datos de una experiencia con los de la otra", () => {
    const fila = { libre_dias: [2], libre_slots: ["20:00"], libre_horario_texto: "Libre", omakase_dias: [6], omakase_slots: ["21:30"], omakase_horario_texto: "Omakase" };
    expect(parseLibreHorario(fila)).toEqual({ dias: [2], slots: ["20:00"], texto: "Libre" });
    expect(parseOmakaseHorario(fila)).toEqual({ dias: [6], slots: ["21:30"], texto: "Omakase" });
    // una base con el SQL 65 y sin el 66: el Omakase queda como siempre
    expect(parseOmakaseHorario({ libre_dias: [2], libre_slots: [], libre_horario_texto: "Libre" })).toEqual(OMAKASE_HORARIO_FALLBACK);
  });
  it("no devuelve los mismos arreglos del respaldo", () => {
    expect(parseOmakaseHorario(null).dias).not.toBe(OMAKASE_HORARIO_FALLBACK.dias);
    expect(parseOmakaseHorario(null).slots).not.toBe(OMAKASE_HORARIO_FALLBACK.slots);
  });
});

describe("turnosDeExperiencia (Kiku Libre y Omakase)", () => {
  const mediodia = ["12:30", "13:00"];
  const delDia = ["12:30", "13:00", "20:00", "20:30", "21:00", "21:30", "22:30"];
  it("sin turnos elegidos: todos los de noche, nunca los de mediodía", () => {
    expect(turnosDeExperiencia(delDia, mediodia, [])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
  });
  it("con turnos elegidos: solo esos", () => {
    expect(turnosDeExperiencia(delDia, mediodia, ["20:30", "20:00"])).toEqual(["20:00", "20:30"]);
  });
  it("si los elegidos ya no existen entre los de noche, vale cualquiera de noche", () => {
    expect(turnosDeExperiencia(delDia, mediodia, ["19:00"])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
    expect(turnosDeExperiencia(delDia, mediodia, ["19:00", "21:00"])).toEqual(["21:00"]);
  });
  it("un turno de mediodía elegido por error no habilita el mediodía", () => {
    expect(turnosDeExperiencia(delDia, mediodia, ["12:30"])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
  });
  it("un día que solo abre al mediodía no tiene turnos de Kiku Libre ni de Omakase", () => {
    expect(turnosDeExperiencia(["12:30", "13:00"], mediodia, [])).toEqual([]);
  });
});

describe("diasDeExperiencia", () => {
  it("los días del dashboard que tienen turno noche", () => {
    expect(diasDeExperiencia([3, 4], [1, 2, 3, 4, 5, 6])).toEqual([3, 4]);
    expect(diasDeExperiencia([2, 5, 0], [1, 2, 3, 4, 5, 6])).toEqual([2, 5]);
  });
  it("sin saber qué días hay noche, o si ninguno coincide, los del dashboard", () => {
    expect(diasDeExperiencia([3, 4], [])).toEqual([3, 4]);
    expect(diasDeExperiencia([0], [2, 3])).toEqual([0]);
  });
});

describe("el renglón de la página del Omakase", () => {
  it("sin horario cargado queda como estaba", () => {
    expect(renglonOmakase(rangoDiasLargo(OMAKASE_HORARIO_FALLBACK.dias, true), OMAKASE_HORARIO_FALLBACK.texto))
      .toBe("Viernes y sábado · Hasta 6 personas por reserva");
  });
  it("con otros días y un horario cargado", () => {
    expect(renglonOmakase(rangoDiasLargo([4, 5, 6], true), "Único turno: 21:00 hs"))
      .toBe("Jueves a sábado · Hasta 6 personas por reserva · Único turno: 21:00 hs");
    expect(renglonOmakase(rangoDiasLargo([6], true), "")).toBe("Sábado · Hasta 6 personas por reserva");
  });
});

describe("cómo se leen los días del Kiku Libre", () => {
  it("lo que muestran la página y la tarjeta del formulario", () => {
    expect(rangoDiasLargo([3, 4], true)).toBe("Miércoles y jueves");
    expect(rangoDiasLargo([2, 3, 4], true)).toBe("Martes a jueves");
    expect(rangoDiasLargo([2, 4, 5], true)).toBe("Martes, jueves y viernes");
    expect(rangoDiasLargo([4], true)).toBe("Jueves");
  });
});
