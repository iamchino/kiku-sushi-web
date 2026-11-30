import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
import { LIBRE_HORARIO_FALLBACK, diasDeKikuLibre, parseLibreHorario, turnosDeKikuLibre } from "@/lib/kikuLibreHorario";
import { rangoDiasLargo } from "@/lib/diasAbiertos";

/**
 * Horario del Kiku Libre (reservas_config.libre_*), cargado en el dashboard.
 * Lo importante: si la base no trae el dato, la web sigue como siempre
 * (miércoles y jueves, turnos de noche), y la regla de los turnos es la misma
 * que valida la base al reservar.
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

describe("turnosDeKikuLibre", () => {
  const mediodia = ["12:30", "13:00"];
  const delDia = ["12:30", "13:00", "20:00", "20:30", "21:00", "21:30", "22:30"];
  it("sin turnos elegidos: todos los de noche, nunca los de mediodía", () => {
    expect(turnosDeKikuLibre(delDia, mediodia, [])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
  });
  it("con turnos elegidos: solo esos", () => {
    expect(turnosDeKikuLibre(delDia, mediodia, ["20:30", "20:00"])).toEqual(["20:00", "20:30"]);
  });
  it("si los elegidos ya no existen entre los de noche, vale cualquiera de noche", () => {
    expect(turnosDeKikuLibre(delDia, mediodia, ["19:00"])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
    expect(turnosDeKikuLibre(delDia, mediodia, ["19:00", "21:00"])).toEqual(["21:00"]);
  });
  it("un turno de mediodía elegido por error no habilita el mediodía", () => {
    expect(turnosDeKikuLibre(delDia, mediodia, ["12:30"])).toEqual(["20:00", "20:30", "21:00", "21:30", "22:30"]);
  });
  it("un día que solo abre al mediodía no tiene turnos de Kiku Libre", () => {
    expect(turnosDeKikuLibre(["12:30", "13:00"], mediodia, [])).toEqual([]);
  });
});

describe("diasDeKikuLibre", () => {
  it("los días del dashboard que tienen turno noche", () => {
    expect(diasDeKikuLibre([3, 4], [1, 2, 3, 4, 5, 6])).toEqual([3, 4]);
    expect(diasDeKikuLibre([2, 5, 0], [1, 2, 3, 4, 5, 6])).toEqual([2, 5]);
  });
  it("sin saber qué días hay noche, o si ninguno coincide, los del dashboard", () => {
    expect(diasDeKikuLibre([3, 4], [])).toEqual([3, 4]);
    expect(diasDeKikuLibre([0], [2, 3])).toEqual([0]);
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
