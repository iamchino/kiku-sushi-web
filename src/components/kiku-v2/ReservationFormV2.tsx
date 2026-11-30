import { useState, useRef, useEffect } from "react";
import {
  Calendar, Clock, Users, User, Loader2, Phone, Mail,
  Salad, Accessibility, MessageSquare, ArrowLeft, ArrowRight, CheckCircle2,
  Sparkles, AlertTriangle, Info, Plus, ChevronLeft, ChevronRight, Gift, Hourglass,
} from "lucide-react";
import { motion, AnimatePresence, useInView } from "framer-motion";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { hoyArgentinaISO, sumarDiasISO, turnoReservable } from "@/lib/horaArgentina";
import { useLibreConfig, formatPesos as fmtPesos } from "@/hooks/useLibreConfig";
import { useLibreHorario } from "@/hooks/useLibreHorario";
import { useOmakaseHorario } from "@/hooks/useOmakaseHorario";
import { diasDeExperiencia, turnosDeExperiencia } from "@/lib/experienciasHorario";
import { rangoDiasLargo } from "@/lib/diasAbiertos";
import { useOmakasePrecio, formatPesos } from "@/hooks/useOmakasePrecio";

/**
 * Form de reserva V2 — flujo wizard por pasos.
 *
 * Siempre se muestra como wizard de 3 pasos (uno por pantalla, el anterior
 * desaparece). Pensado mobile-first pero idéntico en desktop:
 *   Paso 1 · Tipo de experiencia (cards verticales grandes)
 *   Paso 2 · Fecha (scroll horizontal) + Hora (grid de chips) + Personas
 *   Paso 3 · Resumen + datos del cliente
 *
 * Backend: Supabase RPC `crear_reserva` con tipo_experiencia, restricciones,
 * accesibilidad y datos del cliente. Origen 'web' → dispara (1) notificación
 * realtime en el dashboard y (2) un webhook del backend que envía el WhatsApp
 * a Kiku automáticamente (Make/n8n/Zapier). El cliente NO manda nada a mano:
 * solo ve la confirmación en pantalla.
 *
 * Props:
 *   hideHeader: oculta el header interno (kanji 菊 + título "Reservá tu mesa")
 *               para no duplicarlo cuando la página padre ya tiene su propio
 *               encabezado (ej: /reservar).
 */
interface Props {
  hideHeader?: boolean;
}

// ─── Experiencias disponibles ─────────────────────────────────────────────
interface Experiencia {
  id: string;  // "carta_abierta" | "omakase" | "kiku_libre" | slug de un especial
  label: string;
  overline: string;     // kanji o tagline en japonés
  description: string;  // micro descripción
  badge?: string;       // opcional: nota al pie tipo precio
  dias: number[];       // días disponibles (0=Dom .. 6=Sáb)
  diasLabel: string;    // texto corto de días para mostrar en la card
}

// Experiencias FIJAS: siempre disponibles, no dependen de la lista de
// especiales. Los días de acá son el respaldo: los del Omakase y los del Kiku
// Libre salen del dashboard (Configuración → Reservas, un recuadro por
// experiencia) y la base valida lo mismo.
const FIJAS: Experiencia[] = [
  {
    id: "carta_abierta",
    label: "Carta abierta",
    overline: "Sin menú fijo",
    description: "Reservás la mesa y elegís de la carta al llegar al salón.",
    dias: [2, 3, 4, 5, 6],
    diasLabel: "Martes a sábado",
  },
  {
    id: "omakase",
    label: "Omakase",
    overline: "おまかせ",
    description: "Diez pasos de cocina en vivo en la barra del itamae.",
    badge: "$70.000 p/p",
    dias: [5, 6],
    diasLabel: "Viernes y sábado",
  },
  {
    id: "kiku_libre",
    label: "Kiku Libre",
    overline: "食べ放題",
    description: "Sushi + vino ilimitado. Rondas de diez piezas de sushi omakase + vino.",
    badge: "$60.000 p/p",
    dias: [3, 4],
    diasLabel: "Miércoles y jueves",
  },
];

// Rotativas de respaldo: se usan solo si la BD no responde. En operación normal
// las rotativas salen de la tabla `especiales` (gestionadas desde el dashboard).
const ROTATIVAS_FALLBACK: Experiencia[] = [
  {
    id: "umami_del_sur",
    label: "Umami del Sur",
    overline: "南の旨味",
    description: "Cortes argentinos con técnica japonesa.",
    badge: "$39.500 p/p",
    dias: [2],
    diasLabel: "Martes",
  },
  {
    id: "pacifico_y_patagonia",
    label: "Pacífico y Patagonia",
    overline: "太平洋",
    description: "Sashimis y nigiris de pescado fresco.",
    badge: "$39.500 p/p",
    dias: [2],
    diasLabel: "Martes",
  },
];

// ids de las fijas, para deduplicar contra especiales.
const IDS_FIJAS = new Set(FIJAS.map((f) => f.id));

const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

// [2] → "Martes" · [6,3] → "mié, sáb" · [2,3,4,5,6] → "Martes a sábado"
// · [1,2,3,4,5,6] → "Lunes a sábado" · [] → "Según disponibilidad"
export const diasToLabel = (dias: number[]): string => {
  if (!dias || dias.length === 0) return "Según disponibilidad";
  const uno = ["Domingos", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábados"];
  const largo = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const ord = orden.filter((d) => dias.includes(d));
  if (ord.length === 1) return uno[ord[0]];
  // Tramo consecutivo de 3 o más días (lun→dom): "Martes a sábado".
  const consecutivo = ord.length >= 3 && ord.every((d, i) => i === 0 || orden.indexOf(d) === orden.indexOf(ord[i - 1]) + 1);
  if (consecutivo) {
    const ini = largo[ord[0]];
    return `${ini.charAt(0).toUpperCase()}${ini.slice(1)} a ${largo[ord[ord.length - 1]]}`;
  }
  return ord.map((d) => DIAS_CORTOS[d]).join(", ");
};

// Fila de `especiales` (solo las reservables) → card de experiencia.
export interface EspecialRow {
  experiencia: string;
  titulo: string | null;
  titulo_acento: string | null;
  overline: string | null;
  descripcion: string | null;
  precio: number | null;
  precio_nota: string | null;
  dias: number[] | null;
  cta_tipo: string | null;
}
export const mapEspecial = (r: EspecialRow): Experiencia => {
  const dias = Array.isArray(r.dias) ? r.dias : [];
  const label = [r.titulo, r.titulo_acento].filter(Boolean).join(" ").trim() || r.experiencia;
  const badge =
    r.precio != null && Number(r.precio) > 0
      ? `$${Number(r.precio).toLocaleString("es-AR")}${r.precio_nota ? " " + r.precio_nota : " p/p"}`
      : undefined;
  return {
    id: r.experiencia,
    label,
    overline: r.overline || "",
    description: r.descripcion || "",
    badge,
    dias,
    diasLabel: diasToLabel(dias),
  };
};

// Local abierto martes a sábado (0=Dom .. 6=Sáb). Domingo y Lunes cerrado.
const DIAS_ABIERTOS = [2, 3, 4, 5, 6];

// Weekday (0=Dom..6=Sáb) de una fecha "YYYY-MM-DD" evitando líos de timezone.
const weekdayOf = (iso: string) => new Date(iso + "T12:00:00").getDay();

// Primera fecha (>= hoy) cuyo weekday esté permitido. Busca hasta 60 días.
const primeraFechaValida = (desdeIso: string, permitidos: number[]): string => {
  const base = new Date(desdeIso + "T12:00:00");
  for (let i = 0; i < 60; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    if (permitidos.includes(d.getDay())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
  }
  return desdeIso;
};

// ─── Horarios disponibles para reserva online ─────────────────────────────
// Hasta las 22:00 con mesa asignada. 22:30 y 23:00 también se pueden reservar
// pero quedan registrados como ORDEN DE LLEGADA (sin mesa fija).
const HORARIOS_WEB_FALLBACK: string[] = ["20:00", "20:30", "21:00", "21:30", "22:00", "22:30", "23:00"];
const ORDEN_LLEGADA_FALLBACK = new Set<string>(["22:30", "23:00"]);

// ─── Menús del mediodía (KIKU MEDIODÍA) ────────────────────────────────────
// Se gestionan desde el dashboard (Configuración → Reservas) y viven en
// reservas_config.menus_mediodia. Estos son solo el RESPALDO si la base no
// responde. La elección viaja en las notas de la reserva.
type MenuMediodia = {
  id: string;
  nombre: string;
  precio: number | null;
  detalle: string[];
};

const OPCION_CARTA: MenuMediodia = {
  id: "carta",
  nombre: "CARTA HABITUAL",
  precio: null,
  detalle: ["Pedís en el local de nuestra carta de mediodía"],
};

const MENUS_MEDIODIA_FALLBACK: MenuMediodia[] = [
  {
    id: "menu1",
    nombre: "MENÚ 1 · SUSHI",
    precio: 38000,
    detalle: [
      "Entrada: 2 u. de gyozas, korokkes o langostinos furai",
      "Principal: 12 piezas de sushi clásicos o fusión",
      "Bebida: gaseosa o agua",
    ],
  },
  {
    id: "menu2",
    nombre: "MENÚ 2 · COCINA JAPO",
    precio: 30000,
    detalle: [
      "Entrada: 2 u. de gyozas, korokkes o langostinos furai",
      "Principal a elección: ramen chasu · yakimeshi de langostinos o cerdo · tonkatsu",
      "Bebida: gaseosa o agua",
    ],
  },
];

// Cantidad de días que se muestran en el strip horizontal de fechas.
// Para fechas más allá, el chip "Otra fecha" abre el picker nativo.
const DIAS_VISIBLES = 14;

interface SlotInfo {
  hora: string;          // "HH:MM:SS" o "HH:MM"
  cupo_salon: number;
  cupo_barra: number;
  hay_omakase: boolean;
}

// ════════════════════════════════════════════════════════════════════════════
// SUB-COMPONENTES PRIMITIVOS (Chips táctiles para wizard mobile-first)
// ════════════════════════════════════════════════════════════════════════════

const CHIP_BASE =
  "relative flex items-center justify-center border transition-all duration-200 select-none";
const CHIP_SELECTED =
  "bg-v2-champagne text-v2-bg border-v2-champagne shadow-[0_0_28px_rgba(232,212,162,0.22)]";
const CHIP_IDLE =
  "bg-v2-bg/40 border-v2-champagne/15 text-v2-text hover:border-v2-champagne/45 hover:bg-v2-bg/70";
const CHIP_TAP = "active:scale-[0.97]";

// ─── Strip horizontal de fechas (próximos N días + Otra fecha) ────────────
const ChipsFecha = ({
  value, onChange, minDate, maxDate, allowedWeekdays,
}: {
  value: string;
  onChange: (d: string) => void;
  minDate: string;
  /** Última fecha reservable ('YYYY-MM-DD'). */
  maxDate?: string;
  allowedWeekdays: number[];
}) => {
  const hiddenInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Generamos días candidatos y dejamos solo los weekdays permitidos para la
  // experiencia elegida, hasta completar DIAS_VISIBLES chips válidos.
  const baseDate = new Date(minDate + "T00:00:00");
  const dias: Array<{ iso: string; semana: string; num: number; mes: string; esHoy: boolean }> = [];
  for (let i = 0; i < 60 && dias.length < DIAS_VISIBLES; i++) {
    const d = new Date(baseDate);
    d.setDate(baseDate.getDate() + i);
    if (!allowedWeekdays.includes(d.getDay())) continue;
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (maxDate && iso > maxDate) break;
    dias.push({
      iso,
      semana: d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "").toUpperCase(),
      num: d.getDate(),
      mes: d.toLocaleDateString("es-AR", { month: "short" }).replace(".", "").toUpperCase(),
      esHoy: iso === minDate,
    });
  }

  // Si el valor seleccionado no está dentro de los próximos DIAS_VISIBLES
  // mostramos un chip extra con la fecha custom para que se vea seleccionada.
  const customFecha = !dias.find((d) => d.iso === value) && value
    ? new Date(value + "T00:00:00")
    : null;

  const abrirPicker = () => {
    const el = hiddenInputRef.current;
    if (!el) return;
    // showPicker es soportado en navegadores modernos
    try {
      if (typeof el.showPicker === "function") el.showPicker();
      else el.click();
    } catch {
      el.click();
    }
  };

  // Scroll automático al chip seleccionado cuando cambia el valor
  useEffect(() => {
    const node = scrollRef.current?.querySelector<HTMLButtonElement>(`[data-iso="${value}"]`);
    node?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [value]);

  // ─── Desktop helpers: wheel (vertical → horizontal) + drag con mouse ───
  // Convertir scroll vertical de la rueda en scroll horizontal del strip.
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    // Solo si el usuario está scrolleando vertical (deltaY) y no horizontal.
    if (e.deltaY === 0) return;
    e.currentTarget.scrollLeft += e.deltaY;
  };

  // Drag con mouse (click + arrastrar para mover el strip).
  const dragState = useRef<{ active: boolean; startX: number; startLeft: number; moved: boolean }>({
    active: false, startX: 0, startLeft: 0, moved: false,
  });

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    dragState.current = {
      active: true,
      startX: e.pageX,
      startLeft: el.scrollLeft,
      moved: false,
    };
  };
  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragState.current.active) return;
    const el = scrollRef.current;
    if (!el) return;
    const dx = e.pageX - dragState.current.startX;
    if (Math.abs(dx) > 4) dragState.current.moved = true;
    el.scrollLeft = dragState.current.startLeft - dx;
  };
  const endDrag = () => { dragState.current.active = false; };

  // Si el usuario arrastró, evitamos que el click sobre un chip lo seleccione.
  const onChipClickCapture = (e: React.MouseEvent) => {
    if (dragState.current.moved) {
      e.preventDefault();
      e.stopPropagation();
      dragState.current.moved = false;
    }
  };

  const scrollBy = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div className="relative">
      {/* Flechas (solo desktop) */}
      <button
        type="button"
        onClick={() => scrollBy(-200)}
        aria-label="Días anteriores"
        className="hidden sm:flex absolute left-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 items-center justify-center bg-v2-card/90 border border-v2-champagne/25 text-v2-text hover:border-v2-champagne hover:text-v2-champagne transition-colors backdrop-blur-sm"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => scrollBy(200)}
        aria-label="Días siguientes"
        className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 items-center justify-center bg-v2-card/90 border border-v2-champagne/25 text-v2-text hover:border-v2-champagne hover:text-v2-champagne transition-colors backdrop-blur-sm"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>

      <div
        ref={scrollRef}
        onWheel={onWheel}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        onClickCapture={onChipClickCapture}
        className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 sm:px-9 snap-x snap-mandatory cursor-grab active:cursor-grabbing select-none"
        style={{ scrollbarWidth: "none" }}
      >
        <style>{`[data-fecha-strip]::-webkit-scrollbar{display:none}`}</style>

        {dias.map((d) => {
          const selected = d.iso === value;
          return (
            <button
              key={d.iso}
              type="button"
              data-iso={d.iso}
              onClick={() => onChange(d.iso)}
              className={`${CHIP_BASE} ${CHIP_TAP} flex-shrink-0 snap-start flex-col gap-0.5 w-[62px] h-[74px] ${
                selected ? CHIP_SELECTED : CHIP_IDLE
              }`}
            >
              <span className={`text-[14px] tracking-[0.22em] font-medium leading-none ${selected ? "opacity-80" : "opacity-65"}`}>
                {d.esHoy ? "HOY" : d.semana}
              </span>
              <span className="font-display text-[22px] leading-none mt-0.5">
                {d.num}
              </span>
              <span className={`text-[8.5px] tracking-[0.08em] leading-none mt-0.5 ${selected ? "opacity-80" : "opacity-55"}`}>
                {d.mes}
              </span>
            </button>
          );
        })}

        {customFecha && (
          <button
            type="button"
            data-iso={value}
            onClick={abrirPicker}
            className={`${CHIP_BASE} ${CHIP_TAP} flex-shrink-0 snap-start flex-col gap-0.5 w-[62px] h-[74px] ${CHIP_SELECTED}`}
          >
            <span className="text-[14px] tracking-[0.22em] font-medium leading-none opacity-80">
              {customFecha.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "").toUpperCase()}
            </span>
            <span className="font-display text-[22px] leading-none mt-0.5">
              {customFecha.getDate()}
            </span>
            <span className="text-[8.5px] tracking-[0.08em] leading-none mt-0.5 opacity-80">
              {customFecha.toLocaleDateString("es-AR", { month: "short" }).replace(".", "").toUpperCase()}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={abrirPicker}
          className={`${CHIP_BASE} ${CHIP_TAP} ${CHIP_IDLE} flex-shrink-0 snap-start flex-col gap-1 w-[62px] h-[74px]`}
        >
          <Plus className="w-3.5 h-3.5 text-v2-champagne" strokeWidth={2.5} />
          <span className="text-[8.5px] tracking-[0.08em] leading-none opacity-75">
            OTRA<br/>FECHA
          </span>
        </button>
      </div>

      <input
        ref={hiddenInputRef}
        type="date"
        value={value}
        min={minDate}
        max={maxDate}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return;
          if (maxDate && v > maxDate) {
            toast.error("Por la web se puede reservar hasta esa fecha; para más adelante escribinos por WhatsApp");
            return;
          }
          if (!allowedWeekdays.includes(weekdayOf(v))) {
            toast.error("Ese día no está disponible para esta experiencia");
            return;
          }
          onChange(v);
        }}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
      />
    </div>
  );
};

// ─── Grid de chips de hora ────────────────────────────────────────────────
const ChipsHora = ({
  value, onChange, horarios, ordenSet, mediodiaSet,
}: {
  value: string;
  onChange: (t: string) => void;
  horarios: readonly string[];
  ordenSet: Set<string>;
  mediodiaSet?: Set<string>;
}) => {
  if (horarios.length === 0) {
    return (
      <div className="text-center py-7 border border-v2-champagne/15 bg-v2-bg/30">
        <p className="text-base v2-text leading-relaxed">Sin cupos para esa fecha</p>
        <p className="text-[16px] v2-text-muted mt-1">Probá con otra fecha</p>
      </div>
    );
  }

  // Si el día tiene turnos de mediodía, separamos con títulos MEDIODÍA / NOCHE.
  const deMediodia = mediodiaSet ? horarios.filter((h) => mediodiaSet.has(h)) : [];
  const deNoche = mediodiaSet ? horarios.filter((h) => !mediodiaSet.has(h)) : [...horarios];
  if (deMediodia.length > 0) {
    return (
      <div className="space-y-4">
        <div>
          <p className="text-[16px] tracking-[0.12em] uppercase text-v2-champagne mb-2">
            ☀ Mediodía
          </p>
          <ChipsHora value={value} onChange={onChange} horarios={deMediodia} ordenSet={ordenSet} />
        </div>
        {deNoche.length > 0 && (
          <div>
            <p className="text-[16px] tracking-[0.12em] uppercase text-v2-champagne mb-2">
              ☾ Noche
            </p>
            <ChipsHora value={value} onChange={onChange} horarios={deNoche} ordenSet={ordenSet} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
      {horarios.map((t) => {
        const selected = t === value;
        const esOrden = ordenSet.has(t);
        return (
          <button
            key={t}
            type="button"
            onClick={() => onChange(t)}
            className={`${CHIP_BASE} ${CHIP_TAP} flex-col gap-0.5 h-[64px] ${
              selected ? CHIP_SELECTED : CHIP_IDLE
            }`}
          >
            <span className="text-[17px] font-medium tracking-wide leading-none">{t}</span>
            {esOrden && (
              <span
                className={`text-[12px] tracking-[0.04em] uppercase leading-none mt-1 whitespace-nowrap ${
                  selected ? "opacity-80" : "opacity-70"
                }`}
              >
                por llegada
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

// ─── Grid de chips de personas ────────────────────────────────────────────
const ChipsPersonas = ({
  value, onChange, max,
}: {
  value: string;
  onChange: (p: string) => void;
  max: 6 | 10;
}) => {
  const opciones = max === 6
    ? ["1", "2", "3", "4", "5", "6"]
    : ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10+"];
  const cols = max === 6 ? "grid-cols-6" : "grid-cols-5";

  return (
    <div className={`grid ${cols} gap-2`}>
      {opciones.map((n) => {
        const selected = n === value;
        return (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            className={`${CHIP_BASE} ${CHIP_TAP} h-[52px] font-display text-[18px] ${
              selected ? CHIP_SELECTED : CHIP_IDLE
            }`}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
};

// ─── Etiqueta de sección (icono + texto en caps) ──────────────────────────
const SectionLabel = ({
  icon, children, hint,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  hint?: React.ReactNode;
}) => (
  <div className="flex items-center justify-between mb-3">
    <div className="flex items-center gap-2 text-[16px] tracking-[0.12em] uppercase v2-text-muted">
      <span className="text-v2-champagne">{icon}</span>
      {children}
    </div>
    {hint && <span className="text-[16px] tracking-[0.08em] uppercase v2-text-dim">{hint}</span>}
  </div>
);

// ─── Pill read-only para el resumen del paso 3 ────────────────────────────
const SummaryPill = ({ icon, label }: { icon: React.ReactNode; label: string }) => (
  <span className="inline-flex items-center gap-1.5 text-[16px] tracking-wide px-2.5 py-1.5 border border-v2-champagne/25 bg-v2-bg/50 text-v2-text">
    <span className="text-v2-champagne">{icon}</span>
    {label}
  </span>
);

// ─── Lógica pura de días/horarios (testeable) ─────────────────────────────
type DiasCfg = Record<number, { mediodia: boolean; noche: boolean }>;
type SlotsCfg = { mediodia: string[]; noche: string[]; orden: string[] };

// Días de la semana con alguna franja habilitada. Si no hay config, fallback.
export const diasAbiertosDe = (diasCfg: DiasCfg | null, fallback: number[]): number[] => {
  if (!diasCfg) return fallback;
  const ds = Object.entries(diasCfg)
    .filter(([, v]) => v.mediodia || v.noche)
    .map(([k]) => Number(k));
  return ds.length ? ds : fallback;
};

// Horarios candidatos para una fecha ISO, según las franjas de ese día.
export const horariosDeFecha = (
  cfg: SlotsCfg | null,
  diasCfg: DiasCfg | null,
  iso: string,
  fallback: string[],
): string[] => {
  const dow = weekdayOf(iso);
  if (!cfg || !diasCfg || !diasCfg[dow]) return fallback;
  const d = diasCfg[dow];
  let out: string[] = [];
  if (d.mediodia) out = out.concat(cfg.mediodia);
  if (d.noche) out = out.concat(cfg.noche, cfg.orden);
  return Array.from(new Set(out)).sort();
};

// ════════════════════════════════════════════════════════════════════════════
// COMPONENTE PRINCIPAL
// ════════════════════════════════════════════════════════════════════════════

const ReservationFormV2 = ({ hideHeader = false }: Props) => {
  // "Hoy" en hora de Argentina (antes era UTC: desde las 21:00 no se podía
  // reservar para hoy). Se refresca cada minuto para ocultar los turnos que
  // van quedando atrás mientras el form está abierto.
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setAhora(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  const today = hoyArgentinaISO(ahora);
  // Anticipación mínima (minutos) y máxima (días) para reservar por la web.
  // Se editan en el dashboard (Configuración → Reservas). 0 = sin mínimo.
  const [anticip, setAnticip] = useState<{ minMinutos: number; maxDias: number }>({ minMinutos: 0, maxDias: 30 });
  const omakasePrecio = useOmakasePrecio();
  const libreCfg = useLibreConfig();
  // Días y turnos del Kiku Libre y del Omakase, cargados en el dashboard.
  const libreHorario = useLibreHorario();
  const omakaseHorario = useOmakaseHorario();

  // Experiencia
  // Si la URL trae ?experiencia=..., la card llega pre-seleccionada
  const [searchParams] = useSearchParams();
  const experienciaParam = searchParams.get("experiencia");
  const [tipo, setTipo] = useState<string>(experienciaParam ?? "");

  // Experiencias y horarios se cargan de Supabase (gestionados desde el dash).
  // Arrancan con los valores de respaldo para que el form nunca quede vacío.
  const [experiencias, setExperiencias] = useState<Experiencia[]>([...FIJAS, ...ROTATIVAS_FALLBACK]);
  const [cfg, setCfg] = useState<{ mediodia: string[]; noche: string[]; orden: string[] } | null>(null);
  const [diasCfg, setDiasCfg] = useState<Record<number, { mediodia: boolean; noche: boolean }> | null>(null);

  // Fecha / hora / personas
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("20:30");
  const [people, setPeople] = useState("2");
  // Menú elegido para reservas de mediodía ("" = todavía no aplica)
  const [menuMediodia, setMenuMediodia] = useState("");
  // Menús cargados desde el dashboard (null = usar respaldo)
  const [menusDb, setMenusDb] = useState<MenuMediodia[] | null>(null);

  // Datos cliente
  const [name, setName] = useState("");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  const [cumple, setCumple] = useState("");           // fecha de cumpleaños (opcional)
  const [aceptaMarketing, setAceptaMarketing] = useState(false); // opt-in promos
  const [restricciones, setRestricciones] = useState("");
  const [accesibilidad, setAccesibilidad] = useState("");
  const [notas, setNotas] = useState("");

  // UI
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [submitting, setSubmitting] = useState(false);

  // Lista de espera (cuando no hay cupo para la fecha)
  const [waitName, setWaitName] = useState("");
  const [waitTel, setWaitTel] = useState("");
  const [waitSending, setWaitSending] = useState(false);
  const [waitDone, setWaitDone] = useState(false);

  // Cupos por slot (refetch cada vez que cambia la fecha)
  const [slots, setSlots] = useState<SlotInfo[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, margin: "-80px" });

  // ─── Fetch de cupos al cambiar la fecha ─────────────────────────────────
  useEffect(() => {
    if (!date) return;
    let cancelled = false;
    setLoadingSlots(true);
    supabase
      .rpc("slots_disponibles", { p_fecha: date })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.warn("[slots_disponibles] error:", error.message);
          setSlots([]);
        } else {
          setSlots((data || []) as SlotInfo[]);
        }
        setLoadingSlots(false);
      });
    return () => { cancelled = true; };
  }, [date]);

  // ─── Config de reservas (experiencias + horarios) desde Supabase ─────────
  // Filosofía de especiales.ts: si algo falla, quedan los valores de respaldo.
  useEffect(() => {
    let alive = true;
    (async () => {
      const [expRes, cfgRes, diasRes] = await Promise.all([
        supabase
          .from("especiales")
          .select("experiencia,titulo,titulo_acento,overline,descripcion,precio,precio_nota,dias,cta_tipo")
          .eq("activo", true)
          .order("orden", { ascending: true }),
        supabase
          .from("reservas_config")
          .select("mediodia_slots,noche_slots,orden_llegada_slots,menus_mediodia,anticipacion_min_minutos,anticipacion_max_dias")
          .eq("id", 1)
          .maybeSingle(),
        supabase.from("reservas_dias").select("dow,mediodia,noche"),
      ]);
      if (!alive) return;

      // Experiencias = fijas + especiales reservables activos (dedup por id).
      if (!expRes.error && Array.isArray(expRes.data)) {
        const rot = (expRes.data as EspecialRow[])
          .filter((r) => (r.cta_tipo ?? "reservar") === "reservar" && r.experiencia && !IDS_FIJAS.has(r.experiencia))
          .map(mapEspecial);
        setExperiencias([...FIJAS, ...rot]);
      }

      if (!cfgRes.error && cfgRes.data) {
        const a = cfgRes.data as { anticipacion_min_minutos?: number | null; anticipacion_max_dias?: number | null };
        setAnticip({
          minMinutos: Math.max(0, Number(a.anticipacion_min_minutos ?? 0) || 0),
          maxDias: Math.max(1, Number(a.anticipacion_max_dias ?? 30) || 30),
        });
        setCfg({
          mediodia: cfgRes.data.mediodia_slots || [],
          noche: cfgRes.data.noche_slots || [],
          orden: cfgRes.data.orden_llegada_slots || [],
        });
        // Menús del mediodía gestionados desde el dashboard.
        const crudos = (cfgRes.data as { menus_mediodia?: unknown }).menus_mediodia;
        if (Array.isArray(crudos)) {
          const limpios = crudos
            .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
            .filter((m) => m.activo !== false && typeof m.nombre === "string" && m.nombre)
            .map((m, i) => ({
              id: typeof m.id === "string" && m.id ? m.id : `menu-${i}`,
              nombre: String(m.nombre),
              precio: typeof m.precio === "number" ? m.precio : null,
              detalle: Array.isArray(m.detalle) ? m.detalle.map(String) : [],
            }));
          setMenusDb(limpios);
        }
      }

      if (!diasRes.error && Array.isArray(diasRes.data)) {
        const m: Record<number, { mediodia: boolean; noche: boolean }> = {};
        for (const r of diasRes.data) m[r.dow] = { mediodia: !!r.mediodia, noche: !!r.noche };
        setDiasCfg(m);
      }
    })();
    return () => { alive = false; };
  }, []);

  // Si la experiencia pre-elegida (?experiencia=) ya no existe, la limpiamos.
  useEffect(() => {
    if (tipo && tipo !== "kiku_mediodia" && !experiencias.some((x) => x.id === tipo)) setTipo("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experiencias]);

  // Días que el local abre para reservar (alguna franja habilitada).
  const openWeekdays = diasAbiertosDe(diasCfg, DIAS_ABIERTOS);

  // Turnos por orden de llegada (para marcar los chips).
  const ordenLlegadaSet = new Set<string>(
    cfg?.orden?.length ? cfg.orden : Array.from(ORDEN_LLEGADA_FALLBACK),
  );

  // Turnos de mediodía (para agrupar los horarios y ofrecer los menús).
  const mediodiaSet = new Set<string>(cfg?.mediodia ?? []);
  const timeEsMediodia = mediodiaSet.has(time);

  // Menús a ofrecer: los del dashboard (o el respaldo) + "carta habitual".
  const menusMediodia: MenuMediodia[] = [
    ...(menusDb ?? MENUS_MEDIODIA_FALLBACK),
    OPCION_CARTA,
  ];

  // ── Tarjeta "Kiku Mediodía" ───────────────────────────────────────────────
  // Exclusiva de la franja del mediodía. Todo sale de lo que se gestiona en el
  // dashboard: días (reservas_dias), horarios (mediodia_slots) y el precio
  // "desde" (el menú más barato). Si ningún día tiene mediodía, no aparece.
  const diasMediodia = diasCfg
    ? Object.entries(diasCfg).filter(([, v]) => v.mediodia).map(([k]) => Number(k))
    : [];
  const preciosMenus = (menusDb ?? MENUS_MEDIODIA_FALLBACK)
    .map((m) => m.precio)
    .filter((p): p is number => typeof p === "number" && p > 0);
  const cardMediodia: Experiencia | null = diasMediodia.length > 0
    ? {
        id: "kiku_mediodia",
        label: "Kiku Mediodía",
        overline: "昼のキク",
        description: "Almorzá con nuestros menús de mediodía a precio fijo, o con la carta habitual. Elegís el menú al reservar.",
        badge: preciosMenus.length ? `desde $${Math.min(...preciosMenus).toLocaleString("es-AR")}` : undefined,
        dias: diasMediodia,
        diasLabel: diasToLabel(diasMediodia),
      }
    : null;
  const isMediodiaExp = tipo === "kiku_mediodia";
  // "Carta abierta" se ofrece todos los días con turno noche: los que se
  // marcan en Configuración → Reservas (si abren los lunes, aparece el lunes).
  const diasNoche = diasCfg
    ? Object.entries(diasCfg).filter(([, v]) => v.noche).map(([k]) => Number(k))
    : [];
  const cartaAbierta: Experiencia = diasNoche.length
    ? { ...experiencias[0], dias: diasNoche, diasLabel: diasToLabel(diasNoche) }
    : experiencias[0];
  // El Kiku Libre y el Omakase se ofrecen los días que diga el dashboard (y que
  // tengan noche).
  const diasLibre = diasDeExperiencia(libreHorario.dias, diasNoche);
  const diasOmakase = diasDeExperiencia(omakaseHorario.dias, diasNoche);
  const resto = experiencias.slice(1).map((x) =>
    x.id === "kiku_libre" ? { ...x, dias: diasLibre, diasLabel: rangoDiasLargo(diasLibre, true) }
      : x.id === "omakase" ? { ...x, dias: diasOmakase, diasLabel: rangoDiasLargo(diasOmakase, true) }
      : x,
  );
  // Lista final de tarjetas: la de mediodía va segunda, después de carta abierta.
  const experienciasTodo: Experiencia[] = cardMediodia
    ? [cartaAbierta, cardMediodia, ...resto]
    : [cartaAbierta, ...resto];

  // Horarios candidatos para una fecha: según las franjas habilitadas ese día.
  const horariosDelDia = (iso: string): string[] =>
    horariosDeFecha(cfg, diasCfg, iso, HORARIOS_WEB_FALLBACK);

  // ─── Derivados ─────────────────────────────────────────────────────────
  const peopleInt = parseInt(people, 10) || 2;
  const isOmakase = tipo === "omakase";
  const requiereSeña = tipo !== "" && tipo !== "carta_abierta" && tipo !== "kiku_mediodia";

  // Días en los que se puede reservar la experiencia elegida.
  // = días de la experiencia ∩ días que el local abre. Sin experiencia elegida,
  // o experiencia sin días propios, usamos todos los días abiertos.
  const expSel = experienciasTodo.find((x) => x.id === tipo);
  const allowedWeekdays = (() => {
    if (!expSel) return openWeekdays;
    const dias = expSel.dias && expSel.dias.length ? expSel.dias : openWeekdays;
    const inter = dias.filter((d) => openWeekdays.includes(d));
    return inter.length ? inter : openWeekdays;
  })();

  // Si la fecha actual no es un día válido para la experiencia (o es dom/lun),
  // la corregimos automáticamente a la primera fecha válida. También cuando
  // cambian los días permitidos: los del dashboard llegan un instante después
  // de abrir el form (p. ej. /reservar?experiencia=kiku_libre u omakase).
  const allowedKey = allowedWeekdays.join(",");
  useEffect(() => {
    if (!allowedWeekdays.includes(weekdayOf(date))) {
      setDate(primeraFechaValida(today, allowedWeekdays));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo, allowedKey]);

  // Si se elige omakase y el cliente tenía más de 6 personas, lo bajamos a 6
  useEffect(() => {
    if (isOmakase && (people === "10+" || peopleInt > 6)) {
      setPeople("6");
    }
  }, [isOmakase, people, peopleInt]);

  // Helpers de cupo (definidos ANTES de horariosDisponibles para evitar TDZ)
  const slotByHora = (h: string): SlotInfo | undefined =>
    slots.find((s) => (s.hora || "").slice(0, 5) === h);

  const cupoLibreEnSlot = (h: string): number => {
    // El cupo es POR DÍA (uniforme entre slots). Si el slot exacto no vino en la
    // respuesta (ej. turnos de mediodía), usamos cualquiera del día.
    const s = slotByHora(h) ?? slots[0];
    // Fallback antes de que carguen los cupos: salón 34, barra omakase 6.
    if (!s) return isOmakase ? 6 : 34;
    return isOmakase ? s.cupo_barra : s.cupo_salon;
  };

  const slotDisponible = (h: string): boolean => cupoLibreEnSlot(h) >= peopleInt;

  // Asientos de omakase libres ese día (la barra es de 6 y admite varias
  // reservas mientras sumen <= 6). Como el cupo es por día, todos los slots
  // tienen el mismo valor.
  const omakaseLibres = isOmakase
    ? (slots.length > 0 ? (slots[0]?.cupo_barra ?? 6) : 6)
    : 0;
  // Bloqueado para ESTE grupo si no entran sus comensales en lo que queda.
  const omakaseBloqueado = isOmakase && slots.length > 0 && omakaseLibres < peopleInt;

  // Turnos del día que valen para el Kiku Libre y para el Omakase (ver
  // experienciasHorario.ts).
  const turnosLibreDelDia = turnosDeExperiencia(horariosDelDia(date), [...mediodiaSet], libreHorario.slots);
  const turnosOmakaseDelDia = turnosDeExperiencia(horariosDelDia(date), [...mediodiaSet], omakaseHorario.slots);

  const horariosDisponibles = horariosDelDia(date)
    // Turnos que ya pasaron o están demasiado cerca (anticipación mínima del dashboard).
    .filter((t) => turnoReservable(date, t, anticip.minMinutos, ahora))
    .filter((t) => cupoLibreEnSlot(t) >= peopleInt)
    // Con la tarjeta Kiku Mediodía elegida, solo se ofrecen turnos de mediodía.
    .filter((t) => !isMediodiaExp || mediodiaSet.has(t))
    // El Kiku Libre y el Omakase: solo turnos de noche y, si el dashboard eligió
    // algunos, esos.
    .filter((t) => tipo !== "kiku_libre" || turnosLibreDelDia.includes(t))
    .filter((t) => !isOmakase || turnosOmakaseDelDia.includes(t));

  const sinCupoEnFecha = horariosDisponibles.length === 0;
  // Hoy sin turnos porque ya pasaron todos (no por falta de lugar): no tiene
  // sentido ofrecer lista de espera, mejor invitar a elegir otro día.
  const turnosDeHoyYaPasaron = date === today && sinCupoEnFecha
    && horariosDelDia(date).length > 0
    && horariosDelDia(date).every((t) => !turnoReservable(date, t, anticip.minMinutos, ahora));

  // Auto-ajuste de hora si el slot actual ya no está disponible
  const horariosKey = horariosDisponibles.join("|");
  useEffect(() => {
    if (horariosDisponibles.length === 0) {
      if (time !== "") setTime("");
      return;
    }
    if (!horariosDisponibles.includes(time)) {
      setTime(horariosDisponibles[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horariosKey, time]);

  // Si cambia la fecha / experiencia / personas, reseteamos el "ya anotado".
  useEffect(() => {
    setWaitDone(false);
  }, [date, tipo, people]);

  // Menú de mediodía: por defecto "carta habitual" al entrar a un turno de
  // mediodía; se limpia al volver a un horario de noche.
  useEffect(() => {
    if (timeEsMediodia && !menuMediodia) setMenuMediodia("carta");
    if (!timeEsMediodia && menuMediodia) setMenuMediodia("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeEsMediodia]);

  // ─── Lista de espera ─────────────────────────────────────────────────────
  const handleListaEspera = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waitSending) return;
    const n = waitName.trim();
    const t = waitTel.trim();
    if (!n) { toast.error("Falta tu nombre"); return; }
    if (!t) {
      toast.error("Falta tu teléfono", {
        description: "Lo necesitamos para avisarte si se libera un lugar.",
      });
      return;
    }
    setWaitSending(true);
    try {
      const { error } = await supabase.rpc("crear_lista_espera", {
        p_fecha:            date,
        p_personas:         peopleInt,
        p_cliente_nombre:   n,
        p_cliente_telefono: t,
        p_hora:             time ? time + ":00" : null,
        p_cliente_email:    email.trim() || null,
        p_notas:            notas.trim() || null,
        p_tipo_experiencia: (tipo === "kiku_mediodia" ? "carta_abierta" : tipo) || null,
      });
      if (error) {
        toast.error("No pudimos anotarte", {
          description: `${error.message}. Probá de nuevo en unos segundos.`,
        });
      } else {
        setWaitDone(true);
        setWaitName("");
        setWaitTel("");
        toast.success("¡Te anotamos en la lista de espera!", {
          description: "Si se libera un lugar para esa fecha, Kiku te contacta por WhatsApp.",
        });
      }
    } catch (err) {
      toast.error("No pudimos anotarte", {
        description: err instanceof Error ? err.message : "Probá de nuevo en unos segundos.",
      });
    } finally {
      setWaitSending(false);
    }
  };

  // ─── Navegación entre pasos ─────────────────────────────────────────────
  const goToStep2 = () => {
    if (!tipo) {
      toast.error("Elegí una experiencia para continuar");
      return;
    }
    setStep(2);
  };

  const goToStep3 = () => {
    if (!date || !time || !people) {
      toast.error("Completá fecha, hora y personas");
      return;
    }
    if (isOmakase && omakaseBloqueado) {
      toast.error("No quedan asientos de omakase para ese grupo", {
        description: omakaseLibres > 0
          ? `Quedan ${omakaseLibres} en la barra. Probá con menos personas, otra fecha o la lista de espera.`
          : "La barra está completa. Probá con otra fecha o anotate en la lista de espera.",
      });
      return;
    }
    setStep(3);
  };

  // ─── Submit ────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (!tipo) {
      toast.error("Elegí una experiencia");
      setStep(1);
      return;
    }
    if (!date || !time || !people) {
      toast.error("Completá fecha, hora y personas");
      setStep(2);
      return;
    }

    // Validación de cupo (lado cliente, defensa rápida — backend revalida)
    if (isOmakase) {
      if (peopleInt > 6) {
        toast.error("El omakase es para un máximo de 6 personas");
        setStep(2);
        return;
      }
      if (omakaseBloqueado) {
        toast.error("No quedan asientos de omakase para ese grupo", {
          description: omakaseLibres > 0
            ? `Quedan ${omakaseLibres} en la barra. Probá con menos personas u otra fecha.`
            : "La barra está completa para esa fecha. Elegí otra fecha.",
        });
        setStep(2);
        return;
      }
    } else if (!slotDisponible(time)) {
      const libre = cupoLibreEnSlot(time);
      toast.error("Ese horario ya no tiene cupo suficiente", {
        description: libre > 0
          ? `Quedan ${libre} lugares libres en ese turno. Probá con menos personas u otro horario.`
          : "Probá con otro horario.",
      });
      setStep(2);
      return;
    }

    const cleanName = name.trim();
    const cleanTel = telefono.trim();
    if (!cleanName) {
      toast.error("Falta tu nombre");
      return;
    }
    if (!cleanTel) {
      toast.error("Falta tu teléfono", {
        description: "Lo necesitamos por si hay que confirmar la reserva.",
      });
      return;
    }
    // Si pidió recibir promos, necesitamos un email para enviárselas.
    if (aceptaMarketing && !email.trim()) {
      toast.error("Necesitamos tu email para enviarte las promos", {
        description: "Cargá tu email o destildá la opción de novedades.",
      });
      return;
    }

    setSubmitting(true);

    let reservaId: string | null = null;
    let dbError: string | null = null;

    try {
      const { data, error } = await supabase.rpc("crear_reserva", {
        p_fecha:            date,
        p_hora:             time + ":00",
        p_personas:         peopleInt,
        p_cliente_nombre:   cleanName,
        p_cliente_telefono: cleanTel,
        p_cliente_email:    email.trim() || null,
        p_notas:            (() => {
          const partes: string[] = [];
          // Menú de mediodía elegido → visible en el dashboard y para cocina.
          if (timeEsMediodia && menuMediodia && menuMediodia !== "carta") {
            const m = menusMediodia.find((x) => x.id === menuMediodia);
            if (m) partes.push(`${m.nombre}${m.precio ? ` ($${m.precio.toLocaleString("es-AR")})` : ""}`);
          }
          if (people === "10+") partes.push("Grupo de 10 o más personas");
          if (notas.trim()) partes.push(notas.trim());
          return partes.length ? partes.join(" · ") : null;
        })(),
        p_origen:           "web",
        p_duracion_min:     90,
        p_auto_confirmar:   true,
        p_restricciones:    restricciones.trim() || null,
        p_accesibilidad:    accesibilidad.trim() || null,
        // "kiku_mediodia" es una tarjeta del front: para el backend es carta
        // abierta al mediodía (el menú elegido viaja en las notas).
        p_tipo_experiencia: tipo === "kiku_mediodia" ? "carta_abierta" : tipo,
        p_cliente_cumple:   cumple || null,
        p_acepta_marketing: aceptaMarketing,
      });
      if (error) dbError = error.message;
      else reservaId = data as string;
    } catch (err) {
      dbError = err instanceof Error ? err.message : "Error desconocido";
    }

    // La reserva queda registrada en Supabase. Al insertarse con origen='web',
    // un trigger del backend dispara el webhook (Make/n8n/Zapier) que envía el
    // WhatsApp a Kiku automáticamente. El cliente ya no manda nada a mano.
    if (reservaId) {
      // Meta Pixel: reserva concretada → evento de conversión "Schedule".
      // Permite que las campañas de Meta optimicen por reservas, no solo visitas.
      try {
        (window as unknown as { fbq?: (...a: unknown[]) => void }).fbq?.("track", "Schedule");
      } catch { /* pixel bloqueado o ausente: no afecta la reserva */ }
      const shortId = reservaId.slice(0, 8).toUpperCase();
      toast.success("¡Reserva confirmada!", {
        description: requiereSeña
          ? `Código #${shortId}. Kiku te contacta por WhatsApp para coordinar la seña.`
          : `Código #${shortId}. ¡Te esperamos! Kiku te escribe si necesita confirmar algo.`,
      });
      // Reset
      setTipo("");
      setName("");
      setTelefono("");
      setEmail("");
      setCumple("");
      setAceptaMarketing(false);
      setRestricciones("");
      setAccesibilidad("");
      setNotas("");
      setStep(1);
    } else {
      toast.error("No pudimos registrar tu reserva", {
        description: dbError
          ? `${dbError}. Probá de nuevo en unos segundos.`
          : "Probá de nuevo en unos segundos.",
      });
    }

    setSubmitting(false);
  };

  // ─── Bloques reusables ────────────────────────────────────────────────

  // Aviso breve que explica cómo funciona la confirmación
  const renderAvisoConfirmacion = () => {
    // Servicio de mesa: aplica únicamente a la carta de salón
    const avisoCubiertos = tipo === "carta_abierta" && (
      <div className="mt-2.5 flex items-start gap-2.5 px-3.5 py-3 border border-v2-champagne/20 bg-v2-bg/50 text-[16px] v2-text-muted leading-relaxed">
        <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-v2-champagne" />
        <span>
          Solo a la carta se agrega un{" "}
          <strong className="text-v2-text">servicio de mesa de {fmtPesos(libreCfg.cubierto_precio)}</strong>.
        </span>
      </div>
    );

    if (requiereSeña) {
      return (
        <>
          <div className="mt-5 flex items-start gap-2.5 px-3.5 py-3 border border-v2-accent/40 bg-v2-accent/10 text-[16px] v2-text leading-relaxed">
            <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-v2-accent" />
            <span>
              Te bloqueamos la mesa al enviar. Coordinamos la{" "}
              <strong className="text-v2-text">seña de {fmtPesos(libreCfg.libre_sena)} por persona</strong> por WhatsApp
              para asegurar el cupo.
            </span>
          </div>
          {avisoCubiertos}
        </>
      );
    }
    return (
      <>
        <div className="mt-5 flex items-start gap-2.5 px-3.5 py-3 border border-v2-champagne/20 bg-v2-bg/50 text-[16px] v2-text-muted leading-relaxed">
          <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-v2-champagne" />
          <span>
            Los menús con precio fijo se aseguran con una{" "}
            <strong className="text-v2-text">seña de {fmtPesos(libreCfg.libre_sena)} por persona</strong> que
            coordinamos por WhatsApp.
          </span>
        </div>
        {avisoCubiertos}
      </>
    );
  };

  // Cards verticales de tipo de experiencia
  const renderExperienciaCards = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {experienciasTodo.map((exp) => {
        const selected = tipo === exp.id;
        // El precio del Omakase se administra desde el dashboard (web_config).
        const badge = exp.id === "omakase" ? `${formatPesos(omakasePrecio)} p/p`
          : exp.id === "kiku_libre" ? `${formatPesos(libreCfg.libre_precio)} p/p`
          : exp.badge;
        return (
          <button
            key={exp.id}
            type="button"
            onClick={() => setTipo(exp.id)}
            className={`group relative text-left p-5 border transition-all duration-300 overflow-hidden active:scale-[0.99] ${
              selected
                ? "bg-v2-champagne/10 border-v2-champagne shadow-[0_0_32px_rgba(232,212,162,0.10)]"
                : "bg-v2-bg/40 border-v2-champagne/15 hover:border-v2-champagne/50 hover:bg-v2-bg/60"
            }`}
          >
            {selected && (
              <div
                className="absolute -top-12 -right-12 w-40 h-40 blur-3xl pointer-events-none"
                style={{ background: "radial-gradient(circle, hsla(270, 50%, 50%, 0.40), transparent 70%)" }}
              />
            )}

            <div className="relative flex items-start gap-3">
              <span
                className={`mt-1 w-3.5 h-3.5 rounded-full border flex items-center justify-center flex-shrink-0 transition-colors ${
                  selected ? "border-v2-champagne" : "border-v2-champagne/30"
                }`}
              >
                {selected && (
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    className="w-2 h-2 rounded-full bg-v2-champagne"
                  />
                )}
              </span>

              <div className="flex-1 min-w-0">
                <p className="font-jp text-[16px] tracking-[0.12em] text-v2-champagne/80 mb-1">
                  {exp.overline}
                </p>
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <h4 className="font-display text-lg md:text-xl text-v2-text leading-tight">
                    {exp.label}
                  </h4>
                  {badge && (
                    <span className="text-[14px] tracking-[0.08em] uppercase px-1.5 py-0.5 bg-v2-champagne/15 text-v2-champagne border border-v2-champagne/30">
                      {badge}
                    </span>
                  )}
                </div>
                <p className="text-[16px] v2-text-muted leading-relaxed">
                  {exp.description}
                </p>
                <p className="mt-2 inline-flex items-center gap-1.5 text-[16px] tracking-[0.12em] uppercase text-v2-champagne/75">
                  <Calendar className="w-3 h-3" /> {exp.diasLabel}
                </p>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );

  // Bloque fecha + hora + personas con chips (paso 2 del wizard y bloque del singlePage)
  const renderDateBlock = () => (
    <div className="space-y-7">
      {/* Aviso si la barra de omakase no tiene lugar para este grupo */}
      {omakaseBloqueado && (
        <div className="flex items-start gap-2.5 px-3 py-2.5 border border-v2-accent/40 bg-v2-accent/10 text-[16px] v2-text">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-v2-accent" />
          <span>
            {omakaseLibres > 0 ? (
              <>
                <strong>Quedan {omakaseLibres} {omakaseLibres === 1 ? "asiento" : "asientos"} de omakase</strong> para
                esta fecha. Probá con un grupo más chico, otra fecha o anotate en la lista de espera.
              </>
            ) : (
              <>
                <strong>La barra de omakase ya está completa para esta fecha</strong> (6 asientos). Elegí
                otra fecha, otra experiencia o anotate en la lista de espera.
              </>
            )}
          </span>
        </div>
      )}

      <div>
        <SectionLabel icon={<Calendar className="w-3 h-3" />}>Fecha</SectionLabel>
        <ChipsFecha value={date} onChange={setDate} minDate={today} maxDate={sumarDiasISO(today, anticip.maxDias)} allowedWeekdays={allowedWeekdays} />
      </div>

      <div>
        <SectionLabel
          icon={<Clock className="w-3 h-3" />}
          hint={loadingSlots ? <Loader2 className="w-3 h-3 animate-spin opacity-60 inline" /> : undefined}
        >
          Hora
        </SectionLabel>
        <ChipsHora value={time} onChange={setTime} horarios={horariosDisponibles} ordenSet={ordenLlegadaSet} mediodiaSet={mediodiaSet} />
        {!sinCupoEnFecha && ordenLlegadaSet.has(time) && (
          <div className="mt-3 flex items-start gap-2 text-[16px] v2-text-muted leading-relaxed">
            <Info className="w-3 h-3 flex-shrink-0 mt-0.5 text-v2-champagne/70" />
            <span>
              A partir de las 22:30 te tomamos la reserva pero te atendemos por{" "}
              <strong className="text-v2-text">orden de llegada</strong> (sin mesa fija).
            </span>
          </div>
        )}
      </div>

      {/* KIKU MEDIODÍA: elección de menú cuando el horario es de mediodía */}
      {timeEsMediodia && (
        <div>
          <SectionLabel icon={<Clock className="w-3 h-3" />}>Menú de mediodía</SectionLabel>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {menusMediodia.map((m) => {
              const sel = menuMediodia === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMenuMediodia(m.id)}
                  className={`text-left border p-3.5 transition-all active:scale-[0.99] ${
                    sel
                      ? "border-v2-champagne bg-v2-champagne/10"
                      : "border-v2-champagne/20 bg-v2-bg/40 hover:border-v2-champagne/45"
                  }`}
                >
                  <p className={`text-[16px] tracking-[0.14em] font-semibold ${sel ? "text-v2-champagne" : "v2-text"}`}>
                    {m.nombre}
                  </p>
                  {m.precio !== null && (
                    <p className="text-[15px] font-medium v2-text mt-1">
                      ${m.precio.toLocaleString("es-AR")}
                    </p>
                  )}
                  <ul className="mt-2 space-y-1">
                    {m.detalle.map((d, i) => (
                      <li key={i} className="text-[16px] v2-text-muted leading-relaxed">
                        {d}
                      </li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>
          <p className="text-[16px] v2-text-muted mt-2 leading-relaxed">
            El menú elegido queda anotado en tu reserva. Si preferís decidir en el
            local, elegí &quot;Carta habitual&quot;.
          </p>
        </div>
      )}

      <div>
        <SectionLabel
          icon={<Users className="w-3 h-3" />}
          hint={isOmakase ? "MÁX 6" : undefined}
        >
          Personas
        </SectionLabel>
        <ChipsPersonas value={people} onChange={setPeople} max={isOmakase ? 6 : 10} />
      </div>

      {/* Lista de espera: aparece cuando no hay cupo para la fecha/personas */}
      {!loadingSlots && turnosDeHoyYaPasaron && (
        <div className="border border-v2-champagne/25 bg-v2-bg/40 p-4 sm:p-5 flex items-start gap-2.5 text-[16px] v2-text-muted leading-relaxed">
          <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-v2-champagne/80" />
          <span>
            Los turnos de hoy ya pasaron{anticip.minMinutos > 0 ? ` (se reserva con al menos ${anticip.minMinutos >= 60 ? `${Math.round(anticip.minMinutos / 60)} h` : `${anticip.minMinutos} min`} de anticipación)` : ""}.
            Elegí otra fecha, o escribinos por WhatsApp si querés venir ahora.
          </span>
        </div>
      )}

      {!loadingSlots && sinCupoEnFecha && !turnosDeHoyYaPasaron && (
        <div className="border border-v2-accent/35 bg-v2-accent/[0.07] p-4 sm:p-5">
          {waitDone ? (
            <div className="flex items-start gap-2.5 text-[16px] v2-text">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-v2-accent" />
              <span>
                <strong>¡Listo, te anotamos!</strong> Si se libera un lugar para el{" "}
                {new Date(date + "T12:00:00").toLocaleDateString("es-AR", { day: "numeric", month: "long" })}, Kiku
                te escribe por WhatsApp. También podés probar con otra fecha.
              </span>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2.5 mb-3">
                <Hourglass className="w-4 h-4 flex-shrink-0 mt-0.5 text-v2-accent" />
                <div>
                  <p className="text-[15px] font-medium v2-text leading-snug">
                    {isOmakase ? "Barra de omakase completa para esa fecha" : "Esa fecha está completa"}
                  </p>
                  <p className="text-[16px] v2-text-muted leading-relaxed mt-0.5">
                    Dejanos tus datos y te anotamos en la lista de espera. Si se libera un lugar para
                    esa fecha, te contactamos por WhatsApp.
                  </p>
                </div>
              </div>
              <form onSubmit={handleListaEspera} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2.5">
                <input
                  type="text"
                  value={waitName}
                  onChange={(e) => setWaitName(e.target.value)}
                  placeholder="Tu nombre"
                  aria-label="Tu nombre para la lista de espera"
                  className="bg-v2-bg/60 border border-v2-champagne/20 px-3.5 py-2.5 text-base v2-text placeholder:text-v2-text-dim outline-none focus:border-v2-accent transition-colors"
                />
                <input
                  type="tel"
                  value={waitTel}
                  onChange={(e) => setWaitTel(e.target.value)}
                  placeholder="Tu teléfono / WhatsApp"
                  aria-label="Tu teléfono para la lista de espera"
                  className="bg-v2-bg/60 border border-v2-champagne/20 px-3.5 py-2.5 text-base v2-text placeholder:text-v2-text-dim outline-none focus:border-v2-accent transition-colors"
                />
                <button
                  type="submit"
                  disabled={waitSending}
                  className="inline-flex items-center justify-center gap-2 bg-v2-champagne text-v2-bg px-4 py-2.5 text-base font-medium hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap"
                >
                  {waitSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Hourglass className="w-4 h-4" />}
                  Anotarme
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  );

  // Form de datos del cliente (incluye cumpleaños + consentimiento de marketing)
  const renderClientFields = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <Field icon={<User className="w-4 h-4" />} label="Nombre completo *">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Tu nombre"
          required
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim"
        />
      </Field>

      <Field icon={<Phone className="w-4 h-4" />} label="Teléfono *">
        <input
          type="tel"
          value={telefono}
          onChange={(e) => setTelefono(e.target.value)}
          placeholder="(+54) 341 1234567"
          required
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim"
        />
      </Field>

      <Field
        icon={<Mail className="w-4 h-4" />}
        label={aceptaMarketing ? "Email *" : "Email (opcional)"}
      >
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="email@ejemplo.com"
          required={aceptaMarketing}
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim"
        />
      </Field>

      <Field icon={<Gift className="w-4 h-4" />} label="Cumpleaños (opcional)" hint="Para sorprenderte con algo en tu día">
        <input
          type="date"
          value={cumple}
          onChange={(e) => setCumple(e.target.value)}
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim [color-scheme:dark]"
        />
      </Field>

      {/* Consentimiento opt-in para promos / novedades (desmarcado por defecto) */}
      <label className="md:col-span-2 group flex items-start gap-3 bg-v2-bg/60 border border-v2-champagne/10 hover:border-v2-accent transition-colors px-4 py-3 cursor-pointer">
        <input
          type="checkbox"
          checked={aceptaMarketing}
          onChange={(e) => setAceptaMarketing(e.target.checked)}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-v2-champagne cursor-pointer"
        />
        <span className="text-[16px] v2-text-muted leading-relaxed">
          Quiero recibir <strong className="text-v2-text">promos y novedades</strong> de Kiku.
          <span className="block text-[16px] v2-text-dim mt-0.5">
            Usamos tu email y, si lo cargás, tu cumpleaños solo para enviarte beneficios. Podés darte de baja cuando quieras.
          </span>
        </span>
      </label>

      <Field icon={<Salad className="w-4 h-4" />} label="Restricciones alimentarias (opcional)" full hint="Ayudanos a preparar una mejor experiencia">
        <input
          type="text"
          value={restricciones}
          onChange={(e) => setRestricciones(e.target.value)}
          placeholder="ej. vegetariano, celíaco, alergia al maní"
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim"
        />
      </Field>

      <Field icon={<Accessibility className="w-4 h-4" />} label="Accesibilidad (opcional)" full hint="Ayudanos a prepararnos para tu visita">
        <input
          type="text"
          value={accesibilidad}
          onChange={(e) => setAccesibilidad(e.target.value)}
          placeholder="ej. silla de ruedas, planta baja"
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim"
        />
      </Field>

      <Field icon={<MessageSquare className="w-4 h-4" />} label="Pedidos especiales / Notas (opcional)" full>
        <textarea
          value={notas}
          onChange={(e) => setNotas(e.target.value)}
          placeholder="Ocasión especial, cumpleaños, etc."
          rows={3}
          className="w-full bg-transparent outline-none text-base font-normal v2-text placeholder:text-v2-text-dim resize-none"
        />
      </Field>
    </div>
  );

  const tipoLabel = experienciasTodo.find((x) => x.id === tipo)?.label || "";
  const fechaShort = date
    ? new Date(date + "T00:00:00").toLocaleDateString("es-AR", { day: "numeric", month: "short" })
    : "";

  // Pills de resumen para el step 3
  const renderResumen = () => (
    <div className="flex flex-wrap gap-1.5 mb-6 pb-5 border-b border-v2-champagne/10">
      {tipoLabel && <SummaryPill icon={<Sparkles size={11} />} label={tipoLabel} />}
      {fechaShort && <SummaryPill icon={<Calendar size={11} />} label={fechaShort} />}
      {time && <SummaryPill icon={<Clock size={11} />} label={time} />}
      {people && <SummaryPill icon={<Users size={11} />} label={`${people} ${people === "1" ? "persona" : "personas"}`} />}
    </div>
  );

  // Botón submit (re-usado en wizard y singlePage)
  const submitButton = (
    <div className="flex flex-col gap-2">
      <button
        type="submit"
        disabled={submitting}
        className="bg-v2-champagne text-v2-bg font-semibold tracking-[0.28em] uppercase text-[16px] px-7 py-3.5 hover:bg-v2-text hover:-translate-y-px transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 active:scale-[0.98]"
      >
        {submitting ? (
          <><Loader2 className="w-4 h-4 animate-spin" /> Registrando</>
        ) : (
          <>Confirmar reserva <CheckCircle2 className="w-4 h-4" /></>
        )}
      </button>
      {/* Aviso de tratamiento de datos (Ley 25.326, art. 6) */}
      <p className="text-[12px] leading-relaxed v2-text-dim">
        Al confirmar aceptás nuestra{" "}
        <Link to="/privacidad" target="_blank" rel="noopener noreferrer" className="text-v2-champagne hover:underline">política de privacidad</Link>:
        usamos tus datos solo para gestionar la reserva.
      </p>
    </div>
  );

  // Botón continuar full-width (wizard mobile)
  const continueButton = (onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="w-full bg-v2-champagne text-v2-bg font-semibold tracking-[0.28em] uppercase text-[16px] px-6 py-3.5 hover:bg-v2-text hover:-translate-y-px transition-all flex items-center justify-center gap-2 active:scale-[0.98]"
    >
      Continuar <ArrowRight className="w-4 h-4" />
    </button>
  );

  // Botón atrás (link sutil)
  const backButton = (onClick: () => void, disabled = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="text-[16px] tracking-[0.28em] uppercase v2-text-muted hover:text-v2-champagne transition-colors flex items-center gap-2 self-start disabled:opacity-50"
    >
      <ArrowLeft className="w-4 h-4" /> Atrás
    </button>
  );

  // ─── Render ───────────────────────────────────────────────────────────
  return (
    <section
      ref={ref}
      id="reservar"
      className={`v2-legible ${hideHeader ? "py-10 md:py-14" : "py-24 md:py-44"} px-4 md:px-14 ${hideHeader ? "" : "border-t border-v2-champagne/10"} relative overflow-hidden text-center`}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: "radial-gradient(ellipse at center, hsla(270, 50%, 50%, 0.10), transparent 65%)" }}
      />

      <div className="max-w-2xl mx-auto relative">
        {/* Header interno (kanji + título grande) — se oculta cuando la página
            padre ya tiene su propio título (ej: /reservar). */}
        {!hideHeader && (
          <>
            <motion.span
              initial={{ opacity: 0, y: 20 }}
              animate={inView ? { opacity: 1, y: 0 } : {}}
              transition={{ duration: 0.8 }}
              className="font-jp text-4xl md:text-5xl text-v2-champagne block mb-5 opacity-90 text-center"
            >
              菊
            </motion.span>

            <motion.span
              initial={{ opacity: 0 }}
              animate={inView ? { opacity: 1 } : {}}
              transition={{ duration: 0.8, delay: 0.2 }}
              className="font-jp text-[16px] tracking-[0.4em] text-v2-champagne mb-5 block text-center"
            >
              — ご予約 —
            </motion.span>

            <motion.h2
              initial={{ opacity: 0, y: 30 }}
              animate={inView ? { opacity: 1, y: 0 } : {}}
              transition={{ duration: 1.1, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="font-display font-light tracking-[-0.02em] mb-8 leading-none text-center"
              style={{ fontSize: "clamp(40px, 6vw, 80px)" }}
            >
              Reservá tu <span className="font-normal text-v2-champagne">mesa</span>
            </motion.h2>
          </>
        )}

        {/* Step dots: progreso del wizard. Siempre visibles, también cuando
            hideHeader=true (son parte del wizard, no del header decorativo). */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={inView ? { opacity: 1 } : {}}
          transition={{ duration: 0.8, delay: hideHeader ? 0 : 0.45 }}
          className="flex items-center justify-center gap-2 sm:gap-3 mb-7 text-[14px] sm:text-[16px] tracking-[0.06em] sm:tracking-[0.12em] uppercase"
        >
          <StepDot active={step >= 1} done={step > 1} label="Experiencia" />
          <span className="w-4 sm:w-6 h-px bg-v2-champagne/20" />
          <StepDot active={step >= 2} done={step > 2} label="Fecha" />
          <span className="w-4 sm:w-6 h-px bg-v2-champagne/20" />
          <StepDot active={step >= 3} done={false} label="Datos" />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={inView ? { opacity: 1, y: 0 } : {}}
          transition={{ duration: 1, delay: hideHeader ? 0.1 : 0.55 }}
          className="bg-v2-card/60 border border-v2-champagne/24 p-5 sm:p-7 md:p-9 backdrop-blur-xl text-left overflow-hidden"
        >
          {/* ─── Wizard: un paso por pantalla ─────────────────────────── */}
          <AnimatePresence mode="wait" initial={false}>
            {step === 1 && (
              <motion.div
                key="step1"
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -30 }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              >
                <SectionLabel icon={<Sparkles className="w-3 h-3" />}>
                  ¿Qué experiencia querés vivir?
                </SectionLabel>

                {renderExperienciaCards()}
                {renderAvisoConfirmacion()}

                <div className="mt-7">{continueButton(goToStep2)}</div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step2"
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -30 }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
                  <div className="text-[16px] tracking-[0.12em] uppercase v2-text-muted flex items-center gap-2.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-v2-accent animate-pulse-glow" />
                    Elegí cuándo querés venir
                  </div>
                  <div className="text-[16px] tracking-[0.08em] uppercase v2-text-dim">
                    {tipoLabel}
                  </div>
                </div>

                {renderDateBlock()}

                <div className="flex flex-col-reverse md:flex-row md:items-center md:justify-between gap-4 mt-8">
                  {backButton(() => setStep(1))}
                  <div className="w-full md:w-auto">{continueButton(goToStep3)}</div>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.form
                key="step3"
                onSubmit={handleSubmit}
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -30 }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              >
                {/* Resumen visual de la reserva */}
                {renderResumen()}

                <SectionLabel icon={<User className="w-3 h-3" />}>
                  Completá tus datos
                </SectionLabel>
                {renderClientFields()}

                <p className="text-[16px] v2-text-muted mt-5 flex items-start gap-2 leading-relaxed">
                  <span className="w-1.5 h-1.5 rounded-full bg-v2-accent animate-pulse-glow mt-1.5 flex-shrink-0" />
                  <span>
                    Mesa <strong className="text-v2-text">confirmada</strong> al enviar · seguimos por WhatsApp.
                  </span>
                </p>

                <p className="text-[16px] v2-text-muted mt-3 leading-relaxed rounded-lg border border-v2-champagne/15 bg-v2-champagne/[0.03] px-3 py-2.5">
                  Las reservas son <strong className="text-v2-text">no reembolsables</strong>. En caso de
                  inconvenientes, podrá solicitarse un cambio de fecha sujeto a disponibilidad y previa
                  evaluación de la organización.
                </p>

                <div className="flex flex-col-reverse md:flex-row md:items-center md:justify-between gap-4 mt-7">
                  {backButton(() => setStep(2), submitting)}
                  <div className="w-full md:w-auto">{submitButton}</div>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </section>
  );
};

// ─── Helpers ────────────────────────────────────────────────────────────────
const StepDot = ({
  active, done, label,
}: { active: boolean; done: boolean; label: string }) => (
  <span className={`flex items-center gap-1.5 sm:gap-2 whitespace-nowrap ${active ? "text-v2-champagne" : "v2-text-dim"}`}>
    <span
      className={`w-2 h-2 rounded-full transition-colors ${
        done ? "bg-v2-accent" : active ? "bg-v2-champagne" : "bg-v2-text-dim/40"
      }`}
    />
    {label}
  </span>
);

const Field = ({
  icon, label, children, full, hint,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
  full?: boolean;
  hint?: string;
}) => (
  <label
    className={`group flex flex-col gap-1 bg-v2-bg/60 border border-v2-champagne/10 hover:border-v2-accent transition-colors px-4 py-2.5 cursor-pointer ${
      full ? "md:col-span-2" : ""
    }`}
  >
    <span className="text-[14px] uppercase tracking-[0.12em] v2-text-dim flex items-center gap-1.5">
      <span className="text-v2-accent">{icon}</span>
      {label}
    </span>
    {children}
    {hint && (
      <span className="text-[16px] v2-text-dim/80 mt-1">{hint}</span>
    )}
  </label>
);

export default ReservationFormV2;
// (form V2 con captación de clientes para marketing)
