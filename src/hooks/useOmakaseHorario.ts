import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { OMAKASE_HORARIO_FALLBACK, parseOmakaseHorario, type ExperienciaHorario } from "@/lib/experienciasHorario";

/**
 * Días, turnos y renglón de horario del Omakase, leídos de `reservas_config`
 * (se editan en el dashboard: Configuración → Reservas → «Omakase»). Va en una
 * consulta aparte de la del Kiku Libre y de la del resto de la config: si la
 * base todavía no tiene las columnas, falla solo esta y queda el respaldo
 * (viernes y sábado, cualquier turno de noche).
 */
export function useOmakaseHorario(): ExperienciaHorario {
  const [horario, setHorario] = useState<ExperienciaHorario>(OMAKASE_HORARIO_FALLBACK);

  useEffect(() => {
    let alive = true;
    supabase
      .from("reservas_config")
      .select("omakase_dias, omakase_slots, omakase_horario_texto")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive || error || !data) return;
        setHorario(parseOmakaseHorario(data as Record<string, unknown>));
      });
    return () => { alive = false; };
  }, []);

  return horario;
}
