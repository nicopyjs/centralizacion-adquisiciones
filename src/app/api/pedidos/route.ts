import { NextResponse } from "next/server";
import {
  PENDIENTE_APROBACION,
  avisarSupervisores,
  estadoAprobacion,
  norm,
} from "@/lib/aprobacion";
import { AREAS, areaLabel, getSesion, haySesion } from "@/lib/auth";
import { ETIQUETAS_SHEET, leerEtiquetas } from "@/lib/etiquetas";
import { getArticulos, getCategoriasConArticulos } from "@/lib/articulos";
import { CATEGORIAS_MATERIALES_MENORES } from "@/lib/materiales-menores";
import { agregarMensaje, db, normArea } from "@/lib/chat";
import { type LineaRecepcion, avisarAlSolicitante, resumenRecepcion } from "@/lib/avisos";
import { getGoogleEmail, kCorreoPedido } from "@/lib/google-oauth";
import { areasParaEnviar, esDeSolicitante, nombresPropios, sigueAutorizado } from "@/lib/usuarios";
import { getSolicitantes } from "@/lib/solicitantes";
import { CODIGO_ARTICULO_MANUAL } from "@/lib/defontana";
import { guardarSolicitud, leerSolicitud, type SolicitudArticulo } from "@/lib/solicitudes-articulo";
import {
  appendRows,
  articulosSheetId,
  asegurarColumnas,
  batchWriteRanges,
  deleteRow,
  ensureSheet,
  getSpreadsheetMeta,
  readRange,
  writeRange,
} from "@/lib/google-sheets";

const PEDIDOS_SHEET = "Pedidos";
const HEADERS = [
  "Pedido ID",
  "Fecha",
  "Solicitante",
  "Área",
  "Centro de negocio",
  "Centro Código",
  "Fecha entrega",
  "Clasificador 1",
  "Clasificador 2",
  "Despacho",
  "Categoría",
  "Código",
  "Artículo",
  "Unidad",
  "Cantidad",
  "Comentario",
  "Cantidad recibida",
  "Consumo interno",
  "Recepcionado por",
  "Urgente",
  "Fecha recepción bodega",
  "Fecha entrega solicitante",
  "Comentario artículo",
  "Estado pedido",
  "Motivo estado",
  "Motivo anulación artículo",
  "OC asociada",
  "N° presupuesto",
];
// Última columna de encabezados (28 columnas -> A..AB).
const HEADERS_RANGE = `${PEDIDOS_SHEET}!A1:AB1`;
// Rango de datos (sin encabezado).
const DATA_RANGE = `${PEDIDOS_SHEET}!A2:AB`;

/**
 * Servicio Técnico y Transición y Postventa trabajan con presupuestos: el pedido
 * lleva su número, salvo en el centro «General» del área (SSTGNR… / TYPGNR…),
 * donde es opcional.
 */
function pidePresupuesto(centroCodigo: string): boolean {
  const c = centroCodigo.toUpperCase();
  return (c.startsWith("SST") || c.startsWith("TYP")) && !/^(SST|TYP)GNR/.test(c);
}

// Prefijos de centro de negocio -> prefijo del folio del pedido (igual al
// prefijo de área usado en EnviarPedidoForm: RCT, SST, INT).
const PREFIJOS_FOLIO = ["RCT", "SST", "INT", "TYP"];

// Claves sin tildes: se consultan con `norm()`, que las quita.
const PREFIJO_POR_AREA: Record<string, string> = {
  refacciones: "RCT",
  "servicio tecnico": "SST",
  instalaciones: "INT",
  "transicion y postventa": "TYP",
};

/** Prefijo del folio a partir del código de centro (p. ej. "RCTA25008..." -> "RCT"). */
function prefijoFolio(centroCodigo: string): string {
  const cod = centroCodigo.toUpperCase();
  const match = PREFIJOS_FOLIO.find((p) => cod.startsWith(p));
  return match ?? "PED";
}

/**
 * Siguiente folio correlativo para un prefijo (p. ej. "RCT-1", "RCT-2", …).
 * Se calcula leyendo los folios ya usados en la columna A y tomando el mayor
 * número visto para ese prefijo, +1. Pedidos antiguos con formato
 * "PED-<timestamp>" no matchean el patrón y simplemente se ignoran.
 */
async function siguienteFolio(sheetId: string, prefijo: string): Promise<string> {
  const col = await readRange(sheetId, `${PEDIDOS_SHEET}!A2:A`);
  const patron = new RegExp(`^${prefijo}-(\\d+)$`);
  let max = 0;
  for (const row of col) {
    const m = patron.exec(str(row[0]));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefijo}-${max + 1}`;
}

/** Fecha de hoy en horario local como "YYYY-MM-DD" (formato de <input type="date">). */
function hoyYMD(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** "" o "YYYY-MM-DD" válido. */
function fechaValida(s: string): boolean {
  return s === "" || /^\d{4}-\d{2}-\d{2}$/.test(s);
}

type ItemInput = {
  codigo?: unknown;
  nombre?: unknown;
  categoria?: unknown;
  unidad?: unknown;
  cantidad?: unknown;
  comentario?: unknown;
  /** Línea «por crear»: ligada a una solicitud de artículo nuevo. */
  solicitudId?: unknown;
};

type PedidoInput = {
  solicitante?: unknown;
  area?: { label?: unknown; email?: unknown } | null;
  centroNegocio?: { codigo?: unknown; descripcion?: unknown } | null;
  fechaEntrega?: unknown;
  clasificador1?: unknown;
  clasificador2?: unknown;
  despacho?: unknown;
  comentario?: unknown;
  urgente?: unknown;
  presupuesto?: unknown;
  items?: unknown;
};

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v);
}

let encabezadosVerificados = false;

function noAutorizado() {
  return NextResponse.json({ error: "No autorizado." }, { status: 401 });
}

async function asegurarPedidosSheet(sheetId: string) {
  const meta = await getSpreadsheetMeta(sheetId);
  const exists = meta.sheets.some((s) => s.properties.title === PEDIDOS_SHEET);

  if (!exists) {
    await ensureSheet(sheetId, PEDIDOS_SHEET);
    await appendRows(sheetId, PEDIDOS_SHEET, [HEADERS]);
    return;
  }

  // Asegura que la fila de encabezados esté al día.
  const firstRow = await readRange(sheetId, HEADERS_RANGE);
  const current = firstRow[0] ?? [];
  const matches =
    current.length === HEADERS.length &&
    HEADERS.every((h, i) => (current[i] ?? "") === h);
  if (!matches) {
    // Las pestañas nacen con 26 columnas (A..Z): «OC asociada» es la 27.
    await asegurarColumnas(sheetId, PEDIDOS_SHEET, HEADERS.length);
    await writeRange(sheetId, HEADERS_RANGE, [HEADERS]);
  }
}

export async function POST(request: Request) {
  let body: PedidoInput;
  try {
    body = (await request.json()) as PedidoInput;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const solicitante = str(body.solicitante);
  const area = str(body.area?.label);
  const centroCodigo = str(body.centroNegocio?.codigo);
  const centroDescripcion = str(body.centroNegocio?.descripcion);
  const fechaEntrega = str(body.fechaEntrega);
  const clasificador1 = str(body.clasificador1);
  const clasificador2 = str(body.clasificador2);
  let despacho = str(body.despacho);
  const comentario = str(body.comentario);
  const presupuesto = str(body.presupuesto).replace(/\s+/g, " ").slice(0, 60);
  const esUrgente = body.urgente === true;
  // En la planilla: "Sí" si es urgente, vacío si no.
  const urgente = esUrgente ? "Sí" : "";
  // Red de seguridad del lado del servidor: un pedido urgente siempre se
  // retira directo (no pasa por despacho de proveedor/logística).
  if (esUrgente) despacho = "RETIRA SOLICITANTE";
  const rawItems = Array.isArray(body.items) ? (body.items as ItemInput[]) : [];

  if (!solicitante) {
    return NextResponse.json(
      { error: "El campo 'solicitante' es obligatorio." },
      { status: 400 }
    );
  }

  if (!centroCodigo || !centroDescripcion) {
    return NextResponse.json(
      { error: "Debes seleccionar un centro de negocio." },
      { status: 400 }
    );
  }

  if (!clasificador1 || !clasificador2) {
    return NextResponse.json(
      { error: "Clasificador 1 y Clasificador 2 son obligatorios." },
      { status: 400 }
    );
  }

  if (pidePresupuesto(centroCodigo) && !presupuesto) {
    return NextResponse.json(
      { error: "Ingresa el N° de presupuesto (Servicio Técnico y Transición y Postventa)." },
      { status: 400 }
    );
  }

  const items = rawItems
    .map((it) => ({
      codigo: str(it.codigo),
      nombre: str(it.nombre),
      categoria: str(it.categoria),
      unidad: str(it.unidad) || "UN",
      cantidad: Number(it.cantidad),
      comentario: str(it.comentario),
      solicitudId: str(it.solicitudId),
    }))
    .filter((it) => (it.codigo || it.solicitudId) && Number.isFinite(it.cantidad) && it.cantidad > 0);

  if (items.length === 0) {
    return NextResponse.json(
      { error: "El pedido debe tener al menos un artículo con cantidad válida." },
      { status: 400 }
    );
  }

  // Líneas «por crear»: el artículo aún no existe, pero hay una solicitud pendiente
  // de quien envía el pedido. Entran como artículo MANUAL y Gestión lo crea con un clic.
  const emailGoogle = await getGoogleEmail();
  const solicitudesLigadas: SolicitudArticulo[] = [];
  for (const it of items) {
    if (!it.solicitudId) continue;
    const s = emailGoogle ? await leerSolicitud(it.solicitudId).catch(() => null) : null;
    if (!s || s.solicitante !== emailGoogle) {
      return NextResponse.json({ error: "No encontré tu solicitud de artículo nuevo." }, { status: 400 });
    }
    if (s.estado !== "pendiente") {
      return NextResponse.json(
        { error: `La solicitud «${s.nombre}» ya no está pendiente: agrégalo desde el catálogo.` },
        { status: 409 }
      );
    }
    if (s.pedidoId || solicitudesLigadas.some((x) => x.id === s.id)) {
      return NextResponse.json(
        { error: `«${s.nombre}» ya va en otro pedido. Quítalo de este.` },
        { status: 409 }
      );
    }
    solicitudesLigadas.push(s);
    it.codigo = CODIGO_ARTICULO_MANUAL;
    it.nombre = s.nombre;
    it.unidad = s.unidad;
    it.categoria = "";
    it.comentario = it.comentario || s.detalle;
  }

  // Solo artículos que existen en el catálogo: los nuevos se piden crear primero.
  let existentes: Set<string>;
  try {
    existentes = new Set((await getArticulos({ fresco: true })).map((a) => a.codigo));
  } catch {
    return NextResponse.json(
      { error: "No se pudo revisar el catálogo de artículos. Reintenta." },
      { status: 502 }
    );
  }
  const inexistentes = items.filter((it) => !it.solicitudId && !existentes.has(it.codigo));
  if (inexistentes.length > 0) {
    return NextResponse.json(
      {
        error: `Estos artículos no existen en el catálogo: ${inexistentes.map((it) => it.nombre || it.codigo).join(", ")}. Pide que los creen antes de enviar el pedido.`,
      },
      { status: 400 }
    );
  }

  // Sin cuenta @nebchile.cl (los maestros) el pedido queda «Pendiente
  // aprobación» hasta que un supervisor del área lo apruebe. Como esta ruta es
  // pública para ellos, se exige un solicitante de la nómina y un área válida.
  const permitidas = await areasParaEnviar(emailGoogle);
  if (permitidas && !permitidas.some((a) => norm(a) === norm(area))) {
    return NextResponse.json(
      { error: `Tu cuenta solo puede enviar pedidos a: ${permitidas.join(", ")}.` },
      { status: 403 }
    );
  }
  if (permitidas) {
    const prefijos = permitidas.map((a) => PREFIJO_POR_AREA[norm(a)]).filter(Boolean);
    if (!prefijos.some((p) => centroCodigo.toUpperCase().startsWith(p))) {
      return NextResponse.json(
        { error: "Tu cuenta solo puede usar centros de negocio de su propia área." },
        { status: 403 }
      );
    }
  }
  const pendiente = !emailGoogle;
  if (pendiente) {
    if (!AREAS.some((a) => norm(a.label) === norm(area))) {
      return NextResponse.json({ error: "Área inválida." }, { status: 400 });
    }
    if (items.length > 100) {
      return NextResponse.json(
        { error: "Demasiados artículos en un solo pedido (máximo 100)." },
        { status: 400 }
      );
    }
    // Solo Materiales Menores: se valida cada artículo contra el catálogo del
    // servidor (no se confía en la categoría que manda el navegador).
    let nomina: string[];
    try {
      const permitidas = new Set(CATEGORIAS_MATERIALES_MENORES.map(norm));
      const categoriaDe = new Map<string, string>();
      for (const c of await getCategoriasConArticulos()) {
        for (const a of c.articulos) categoriaDe.set(a.codigo, c.categoria);
      }
      const fuera = items.find((it) => {
        const cat = categoriaDe.get(it.codigo);
        return !cat || !permitidas.has(norm(cat));
      });
      if (fuera) {
        return NextResponse.json(
          {
            error: `El artículo ${fuera.codigo} no es de Materiales Menores. Pídelo a tu supervisor.`,
          },
          { status: 403 }
        );
      }
      for (const it of items) it.categoria = categoriaDe.get(it.codigo) ?? it.categoria;
      nomina = await getSolicitantes({ fresco: true });
    } catch {
      return NextResponse.json(
        { error: "No se pudo verificar tu pedido. Inténtalo de nuevo en un momento." },
        { status: 503 }
      );
    }
    if (!nomina.some((n) => norm(n) === norm(solicitante))) {
      return NextResponse.json(
        { error: "Elige tu nombre de la lista de solicitantes." },
        { status: 403 }
      );
    }
  }

  const sheetId = articulosSheetId();

  try {
    await asegurarPedidosSheet(sheetId);

    const pedidoId = await siguienteFolio(sheetId, prefijoFolio(centroCodigo));
    const fecha = new Date().toISOString();

    const rows = items.map((it) => [
      pedidoId,
      fecha,
      solicitante,
      area,
      centroDescripcion,
      centroCodigo,
      fechaEntrega,
      clasificador1,
      clasificador2,
      despacho,
      it.categoria,
      it.codigo,
      it.nombre,
      it.unidad,
      it.cantidad,
      comentario,
      "",
      "",
      "",
      urgente,
      "", // Fecha recepción bodega
      "", // Fecha entrega solicitante
      it.comentario, // Comentario artículo
      pendiente ? PENDIENTE_APROBACION : "", // Estado pedido (Cerrado / Anulado / pendiente de aprobación)
      "", // Motivo estado
      "", // Motivo anulación artículo (vacío = artículo vigente)
      "", // OC asociada
      presupuesto, // N° presupuesto
    ]);

    await appendRows(sheetId, PEDIDOS_SHEET, rows);
    for (const s of solicitudesLigadas) {
      await guardarSolicitud({ ...s, pedidoId });
    }

    if (pendiente) {
      await avisarSupervisores({
        pedidoId,
        area,
        solicitante,
        centro: centroDescripcion,
        lineas: rows.length,
        urgente: esUrgente,
        origen: new URL(request.url).origin,
      });
    }

    return NextResponse.json({ ok: true, pedidoId, lineas: rows.length, pendiente });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export type PedidoItem = {
  fila: number;
  categoria: string;
  codigo: string;
  nombre: string;
  unidad: string;
  cantidad: number;
  cantidadRecibida: number | null;
  consumoInterno: string;
  recepcionadoPor: string;
  /** Fecha en que el pedido llega a bodega de Adquisiciones ("YYYY-MM-DD"). Editable. */
  fechaRecepcionBodega: string;
  /** Fecha en que se entrega al solicitante/supervisor ("YYYY-MM-DD"). Editable. */
  fechaEntregaSolicitante: string;
  /** Comentario/detalle propio de este artículo, escrito al armar el pedido. */
  comentarioArticulo: string;
  /** Artículo anulado por Adquisiciones: no cuenta como pedido ni se recibe. */
  anulado: boolean;
  motivoAnulacion: string;
  /** N° de la OC de Defontana a la que Adquisiciones asoció este artículo ("" = en gestión). */
  ocAsociada: string;
};

export type EstadoManual = "" | "cerrado" | "anulado";

export type PedidoResumen = {
  pedidoId: string;
  fecha: string;
  solicitante: string;
  area: string;
  centroNegocio: string;
  centroCodigo: string;
  fechaEntrega: string;
  clasificador1: string;
  clasificador2: string;
  despacho: string;
  comentario: string;
  urgente: boolean;
  /** Cierre/anulación decidido por Adquisiciones; vacío = estado según lo recibido. */
  estadoManual: EstadoManual;
  motivoEstado: string;
  /** N° del presupuesto que respalda el pedido (Servicio Técnico y TYP). */
  presupuesto: string;
  /** Etiquetas que el área le puso para organizarse (pestaña Etiquetas). */
  etiquetas: string[];
  /** Pedido reciente cuyo correo de solicitud no quedó registrado (no salió). */
  sinCorreo?: boolean;
  items: PedidoItem[];
};

/** Días hacia atrás en que se avisa un correo faltante (los antiguos no llevan registro). */
const DIAS_SIN_CORREO = 10;

export async function GET() {
  // Adquisiciones ve todo; supervisor/maestro solo los pedidos de su área
  // (solo lectura: PATCH exige Adquisiciones).
  const sesion = await getSesion();
  if (!sesion) return noAutorizado();
  const soloArea =
    sesion.perfil !== "adquisiciones" && sesion.area
      ? areaLabel(sesion.area).toLowerCase()
      : null;
  if (sesion.perfil !== "adquisiciones" && !soloArea) return noAutorizado();
  // Un supervisor solo ve los pedidos que él mismo pidió (ver `PROPIOS` en usuarios.ts);
  // las jefaturas, cuentas compartidas y el admin ven toda el área.
  const emailSesion = await getGoogleEmail();
  // Si se le quitó la cuenta o el área, pierde el acceso aunque su cookie siga vigente.
  if (sesion.perfil === "supervisor" && !(await sigueAutorizado(emailSesion, sesion.area))) {
    return noAutorizado();
  }
  const propios = sesion.perfil === "supervisor" ? await nombresPropios(emailSesion) : null;

  const sheetId = articulosSheetId();
  try {
    const meta = await getSpreadsheetMeta(sheetId);
    const exists = meta.sheets.some((s) => s.properties.title === PEDIDOS_SHEET);
    if (!exists) {
      return NextResponse.json({ pedidos: [] });
    }

    const rows = await readRange(sheetId, DATA_RANGE);
    const etiquetasPorPedido = meta.sheets.some(
      (s) => s.properties.title === ETIQUETAS_SHEET
    )
      ? await leerEtiquetas(sheetId)
      : new Map<string, string[]>();
    const porPedido = new Map<string, PedidoResumen>();

    rows.forEach((row, i) => {
      const pedidoId = str(row[0]);
      if (!pedidoId) return;
      // Los pedidos por aprobar o rechazados no llegan a esta lista: se
      // gestionan en /api/pedidos/aprobacion.
      if (estadoAprobacion(str(row[23]))) return;
      const fila = i + 2; // +2: encabezado en fila 1, datos desde fila 2.

      let pedido = porPedido.get(pedidoId);
      if (!pedido) {
        pedido = {
          pedidoId,
          fecha: str(row[1]),
          solicitante: str(row[2]),
          area: str(row[3]),
          centroNegocio: str(row[4]),
          centroCodigo: str(row[5]),
          fechaEntrega: str(row[6]),
          clasificador1: str(row[7]),
          clasificador2: str(row[8]),
          despacho: str(row[9]),
          comentario: str(row[15]),
          // Los pedidos anteriores a esta columna quedan como no urgentes.
          urgente: ["si", "sí", "s", "1", "true", "urgente"].includes(
            str(row[19]).toLowerCase()
          ),
          estadoManual: (
            { cerrado: "cerrado", anulado: "anulado" } as Record<string, EstadoManual>
          )[str(row[23]).toLowerCase()] ?? "",
          motivoEstado: str(row[24]),
          presupuesto: str(row[27]),
          etiquetas: etiquetasPorPedido.get(pedidoId) ?? [],
          items: [],
        };
        porPedido.set(pedidoId, pedido);
      }

      const cantidadRecibidaRaw = str(row[16]);
      pedido.items.push({
        fila,
        categoria: str(row[10]),
        codigo: str(row[11]),
        nombre: str(row[12]),
        unidad: str(row[13]),
        cantidad: Number(row[14]) || 0,
        cantidadRecibida:
          cantidadRecibidaRaw === "" ? null : Number(cantidadRecibidaRaw),
        consumoInterno: str(row[17]),
        recepcionadoPor: str(row[18]),
        fechaRecepcionBodega: str(row[20]),
        fechaEntregaSolicitante: str(row[21]),
        comentarioArticulo: str(row[22]),
        anulado: str(row[25]) !== "",
        motivoAnulacion: str(row[25]),
        ocAsociada: str(row[26]),
      });
    });

    // Pedidos recientes sin cadena de correo registrada: el correo no salió.
    const desde = new Date(Date.now() - DIAS_SIN_CORREO * 86_400_000).toISOString();
    const recientes = Array.from(porPedido.values()).filter(
      (p) => p.fecha >= desde && p.estadoManual === ""
    );
    await Promise.all(
      recientes.map(async (p) => {
        try {
          if (!(await db().exists(kCorreoPedido(p.pedidoId)))) p.sinCorreo = true;
        } catch {
          // Sin Redis no se puede saber: no se avisa.
        }
      })
    );

    const pedidos = Array.from(porPedido.values())
      .filter(
        (p) =>
          (soloArea === null || p.area.trim().toLowerCase() === soloArea) &&
          esDeSolicitante(propios, p.solicitante)
      )
      .sort((a, b) => b.fecha.localeCompare(a.fecha));

    return NextResponse.json({ pedidos });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

type PatchInput = {
  fila?: unknown;
  cantidadRecibida?: unknown;
  consumoInterno?: unknown;
  recepcionadoPor?: unknown;
  /** "YYYY-MM-DD" o "" para borrarla. Si no viene, no se toca (salvo auto-relleno). */
  fechaRecepcionBodega?: unknown;
  /** "YYYY-MM-DD" o "" para borrarla. Si no viene, no se toca (salvo auto-relleno). */
  fechaEntregaSolicitante?: unknown;
};

export async function PATCH(request: Request) {
  if (!(await haySesion())) return noAutorizado();
  let body: PatchInput;
  try {
    body = (await request.json()) as PatchInput;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const fila = Number(body.fila);
  if (!Number.isInteger(fila) || fila < 2) {
    return NextResponse.json(
      { error: "El campo 'fila' es inválido." },
      { status: 400 }
    );
  }

  const sheetId = articulosSheetId();

  try {
    // Una vez por instancia: pone al día la fila de encabezados (p. ej. el
    // renombre de «Parte de entrada» a «Recepcionado por») sin esperar a que
    // se registre un pedido nuevo.
    if (!encabezadosVerificados) {
      await asegurarPedidosSheet(sheetId);
      encabezadosVerificados = true;
    }

    // Lee los valores actuales de la fila para no pisar los campos que no
    // vienen en este PATCH (se guarda de a un campo o de a varios). Incluye
    // T (Urgente, para no perderlo al reescribir el bloque) y U/V (las dos
    // fechas, para saber si ya estaban registradas).
    const actual = await readRange(sheetId, `${PEDIDOS_SHEET}!Q${fila}:V${fila}`);
    const [
      curRecibida = "",
      curConsumo = "",
      curRecepcion = "",
      curUrgente = "",
      curFechaBodega = "",
      curFechaSolicitante = "",
    ] = actual[0] ?? [];

    const cantidadRecibida =
      body.cantidadRecibida === undefined
        ? curRecibida
        : body.cantidadRecibida === null || body.cantidadRecibida === ""
          ? ""
          : Number(body.cantidadRecibida);
    const consumoInterno =
      body.consumoInterno === undefined ? curConsumo : str(body.consumoInterno);
    const recepcionadoPor =
      body.recepcionadoPor === undefined ? curRecepcion : str(body.recepcionadoPor);

    if (
      typeof cantidadRecibida === "number" &&
      !Number.isFinite(cantidadRecibida)
    ) {
      return NextResponse.json(
        { error: "La cantidad recibida debe ser un número." },
        { status: 400 }
      );
    }

    // Las dos fechas del KPI de cumplimiento son editables desde el panel:
    // 1) cuándo llega el pedido a bodega de Adquisiciones.
    // 2) cuándo se le entrega al solicitante/supervisor.
    // Si el PATCH trae la fecha explícita (el usuario la tipeó o la borró en
    // el campo de fecha), esa manda. Si no viene, pero sí viene la cantidad
    // recibida / el nombre de quien recepcionó por primera vez, se rellena
    // sola con la fecha de hoy como comodidad (y se puede corregir después).
    let fechaRecepcionBodega = str(curFechaBodega);
    if (body.fechaRecepcionBodega !== undefined) {
      fechaRecepcionBodega = str(body.fechaRecepcionBodega);
    } else if (
      body.cantidadRecibida !== undefined &&
      cantidadRecibida !== "" &&
      !fechaRecepcionBodega
    ) {
      fechaRecepcionBodega = hoyYMD();
    }

    let fechaEntregaSolicitante = str(curFechaSolicitante);
    if (body.fechaEntregaSolicitante !== undefined) {
      fechaEntregaSolicitante = str(body.fechaEntregaSolicitante);
    } else if (
      body.recepcionadoPor !== undefined &&
      recepcionadoPor !== "" &&
      !fechaEntregaSolicitante
    ) {
      fechaEntregaSolicitante = hoyYMD();
    }

    if (!fechaValida(fechaRecepcionBodega) || !fechaValida(fechaEntregaSolicitante)) {
      return NextResponse.json(
        { error: "Fecha inválida (debe ser AAAA-MM-DD)." },
        { status: 400 }
      );
    }

    await writeRange(sheetId, `${PEDIDOS_SHEET}!Q${fila}:V${fila}`, [
      [
        cantidadRecibida,
        consumoInterno,
        recepcionadoPor,
        curUrgente,
        fechaRecepcionBodega,
        fechaEntregaSolicitante,
      ],
    ]);

    return NextResponse.json({
      ok: true,
      fechaRecepcionBodega,
      fechaEntregaSolicitante,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Elimina un artículo (una fila) de un pedido. Solo Adquisiciones.
 * Body: `{ pedidoId, fila, codigo }`. Como las filas se desplazan al borrar,
 * se verifica que la fila indicada siga siendo ese pedido y ese artículo
 * (por si el panel tenía datos desactualizados). No se puede quitar el último
 * artículo de un pedido: para eso está «Anular».
 */
export async function DELETE(request: Request) {
  if (!(await haySesion())) return noAutorizado();
  let body: { pedidoId?: unknown; fila?: unknown; codigo?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const pedidoId = str(body.pedidoId);
  const codigo = str(body.codigo);
  const fila = Number(body.fila);
  if (!pedidoId || !Number.isInteger(fila) || fila < 2) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }

  const sheetId = articulosSheetId();
  try {
    const rows = await readRange(sheetId, `${PEDIDOS_SHEET}!A2:O`);
    const delPedido = rows.filter((r) => str(r[0]) === pedidoId);
    const objetivo = rows[fila - 2];
    if (!objetivo || str(objetivo[0]) !== pedidoId || str(objetivo[11]) !== codigo) {
      return NextResponse.json(
        { error: "El pedido cambió. Recarga la lista e inténtalo de nuevo." },
        { status: 409 }
      );
    }
    if (delPedido.length <= 1) {
      return NextResponse.json(
        {
          error:
            "No se puede quitar el único artículo del pedido. Usa «Anular» para el pedido completo.",
        },
        { status: 400 }
      );
    }
    await deleteRow(sheetId, PEDIDOS_SHEET, fila);
    // Constancia en el chat: borrar una línea no deja otro rastro.
    try {
      await agregarMensaje(pedidoId, normArea(str(objetivo[3])), {
        id: crypto.randomUUID(),
        rol: "adquisiciones",
        autor: "Adquisiciones",
        texto: `🗑️ Pedido modificado: se eliminó «${str(objetivo[12])} × ${str(objetivo[14])}» (${codigo}) del pedido.`,
        ts: Date.now(),
        adjuntos: [],
      });
    } catch {
      // el aviso es secundario: la línea ya se eliminó
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

type LineaLote = PatchInput;

/**
 * Guardado en lote desde el panel de gestión: recibe `{ lineas: [...] }` con
 * los mismos campos que PATCH, lee Q:V una sola vez y escribe todas las filas
 * en una sola llamada. Mucho más rápido (y menos expuesto a límites de cuota
 * de Google) que un PATCH por artículo.
 */
export async function PUT(request: Request) {
  if (!(await haySesion())) return noAutorizado();
  let body: { lineas?: unknown };
  try {
    body = (await request.json()) as { lineas?: unknown };
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const lineas = Array.isArray(body.lineas) ? (body.lineas as LineaLote[]) : [];
  if (lineas.length === 0) {
    return NextResponse.json({ error: "No hay líneas para guardar." }, { status: 400 });
  }
  if (lineas.length > 500) {
    return NextResponse.json({ error: "Demasiadas líneas en un solo guardado." }, { status: 400 });
  }

  const sheetId = articulosSheetId();
  try {
    if (!encabezadosVerificados) {
      await asegurarPedidosSheet(sheetId);
      encabezadosVerificados = true;
    }

    // Una sola lectura de Q:V para todas las filas (T, Urgente, se conserva).
    const bloque = await readRange(sheetId, `${PEDIDOS_SHEET}!Q2:V`);
    const data: { range: string; values: (string | number)[][] }[] = [];
    const resultados: {
      fila: number;
      fechaRecepcionBodega: string;
      fechaEntregaSolicitante: string;
    }[] = [];

    for (const l of lineas) {
      const fila = Number(l.fila);
      if (!Number.isInteger(fila) || fila < 2) {
        return NextResponse.json({ error: "El campo 'fila' es inválido." }, { status: 400 });
      }
      const [
        curRecibida = "",
        curConsumo = "",
        curRecepcion = "",
        curUrgente = "",
        curFechaBodega = "",
        curFechaSolicitante = "",
      ] = bloque[fila - 2] ?? [];

      const cantidadRecibida =
        l.cantidadRecibida === undefined
          ? curRecibida
          : l.cantidadRecibida === null || l.cantidadRecibida === ""
            ? ""
            : Number(l.cantidadRecibida);
      if (typeof cantidadRecibida === "number" && !Number.isFinite(cantidadRecibida)) {
        return NextResponse.json(
          { error: "La cantidad recibida debe ser un número." },
          { status: 400 }
        );
      }
      const consumoInterno =
        l.consumoInterno === undefined ? curConsumo : str(l.consumoInterno);
      const recepcionadoPor =
        l.recepcionadoPor === undefined ? curRecepcion : str(l.recepcionadoPor);
      const fechaRecepcionBodega =
        l.fechaRecepcionBodega === undefined
          ? str(curFechaBodega)
          : str(l.fechaRecepcionBodega);
      const fechaEntregaSolicitante =
        l.fechaEntregaSolicitante === undefined
          ? str(curFechaSolicitante)
          : str(l.fechaEntregaSolicitante);
      if (!fechaValida(fechaRecepcionBodega) || !fechaValida(fechaEntregaSolicitante)) {
        return NextResponse.json(
          { error: "Fecha inválida (debe ser AAAA-MM-DD)." },
          { status: 400 }
        );
      }

      data.push({
        range: `${PEDIDOS_SHEET}!Q${fila}:V${fila}`,
        values: [
          [
            cantidadRecibida,
            consumoInterno,
            recepcionadoPor,
            curUrgente,
            fechaRecepcionBodega,
            fechaEntregaSolicitante,
          ],
        ],
      });
      resultados.push({ fila, fechaRecepcionBodega, fechaEntregaSolicitante });
    }

    // Cuando una línea queda con cantidad recibida y fecha de llegada a bodega, se le
    // pide a quien hizo el pedido que pase a retirar (para poder hacer el PE_CD).
    const guardadoDe = new Map(resultados.map((r) => [r.fila, r]));
    const nuevasRecibidas = new Map<number, number>();
    for (const l of lineas) {
      if (l.cantidadRecibida === undefined || l.cantidadRecibida === null || l.cantidadRecibida === "") continue;
      nuevasRecibidas.set(Number(l.fila), Number(l.cantidadRecibida));
    }
    const recepciones: { folio: string; area: string; lineas: LineaRecepcion[]; huella: string }[] =
      [];
    if (nuevasRecibidas.size > 0) {
      try {
        const filas = await readRange(sheetId, `${PEDIDOS_SHEET}!A2:Z`);
        const folios = new Set(
          Array.from(nuevasRecibidas.keys()).map((f) => str(filas[f - 2]?.[0])).filter(Boolean)
        );
        for (const folio of folios) {
          const lineasPedido = filas
            .map((r, i) => ({ r, fila: i + 2 }))
            .filter(({ r }) => str(r[0]) === folio && str(r[25]) === "");
          if (lineasPedido.length === 0) continue;
          if (["cerrado", "anulado"].includes(str(lineasPedido[0].r[23]).toLowerCase())) continue;
          // Se avisa cuando alguna línea completa ahora ambos datos (o entra más
          // cantidad) y todavía no figura entregada; el correo lleva todo el pedido.
          const hayIngreso = lineasPedido.some(({ r, fila }) => {
            const nueva = nuevasRecibidas.get(fila) ?? 0;
            const g = guardadoDe.get(fila);
            if (nueva <= 0 || !g?.fechaRecepcionBodega || g.fechaEntregaSolicitante) return false;
            // r es la fila antes de guardar: Q = recibida (16), U = llegó a bodega (20).
            return nueva > (Number(r[16]) || 0) || str(r[20]) === "";
          });
          if (!hayIngreso) continue;
          const lineasRecepcion = lineasPedido.map(({ r, fila }) => ({
            nombre: str(r[12]),
            unidad: str(r[13]),
            pedida: Number(r[14]) || 0,
            recibida: nuevasRecibidas.get(fila) ?? (Number(r[16]) || 0),
          }));
          recepciones.push({
            folio,
            area: str(lineasPedido[0].r[3]),
            lineas: lineasRecepcion,
            // Mismo estado, mismo aviso: un doble clic no manda el correo dos veces.
            huella: lineasRecepcion.map((l) => l.recibida).join("-"),
          });
        }
      } catch {
        // sin aviso: el guardado de las cantidades no depende de esto
      }
    }

    await batchWriteRanges(sheetId, data);
    await Promise.all(
      recepciones.map(({ folio, area, lineas: ls, huella }) => {
        const r = resumenRecepcion(ls);
        return avisarAlSolicitante(
          folio,
          area,
          `${r.texto} Pasa a retirar tus materiales para poder gestionar el parte de entrada costo directo.`,
          { clave: `recepcion:${folio}:${huella}`, ttlSegundos: 6 * 3600 },
          {
            correo: true,
            titulo: "Pasa a retirar tus materiales",
            introCorreo: `${
              r.completo
                ? "Tu pedido llegó completo a bodega de Adquisiciones."
                : "Llegó parte de tu pedido a bodega de Adquisiciones."
            } Pasa a retirar tus materiales para que podamos gestionar el Parte de Entrada Costo Directo.`,
            conReporte: true,
            listas: r.listas,
          }
        );
      })
    );
    return NextResponse.json({ ok: true, resultados });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
