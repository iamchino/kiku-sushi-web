import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { LIBRE_HORARIO_FALLBACK, parseLibreHorario, type LibreHorario } from "@/lib/experienciasHorario";

/**
 * Días, turnos y renglón de horario del Kiku Libre, leídos de
 * `reservas_config` (se editan en el dashboard: Configuración → Reservas →
 * «Kiku Libre»). Va en una consulta aparte de la del resto de la config: si la
 * base todavía no tiene las columnas, falla solo esta y queda el respaldo.
 */
export function useLibreHorario(): LibreHorario {
  const [horario, setHorario] = useState<LibreHorario>(LIBRE_HORARIO_FALLBACK);

  useEffect(() => {
    let alive = true;
    supabase
      .from("reservas_config")
      .select("libre_dias, libre_slots, libre_horario_texto")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive || error || !data) return;
        setHorario(parseLibreHorario(data as Record<string, unknown>));
      });
    return () => { alive = false; };
  }, []);

  return horario;
}
