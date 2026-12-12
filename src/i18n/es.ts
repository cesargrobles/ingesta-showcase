/**
 * Every user-facing string, in Spanish (Spain). Components must take their
 * text from here so wording can be adjusted in one place and no English ever
 * reaches the user. Stored values (statuses, types…) stay in English and are
 * mapped to labels through the records below.
 */
import type {
  AlbaranSubtype,
  DataResidency,
  DocType,
  DocumentStatus,
  GoldSplit,
  ScanQuality,
  UserRole,
} from "@/lib/domain/document";
import type { ExtractorPolicyCode } from "@/lib/config/extractors";
import type { ExtractorKind } from "@/lib/config/settings";
import type { UserPhaseId } from "@/lib/pipeline/phases";
import type { IssueCode, IssueSeverity } from "@/lib/extraction/issues";
import type { NormalizedUnit, ReadabilityStatus } from "@/lib/extraction/schema/albaran";
import type { ExtractionErrorCode } from "@/lib/extraction/types";
import type { DocumentErrorCode } from "@/lib/pipeline/errors";
import type { IllegibleCode } from "@/lib/preprocess/preprocess";

const status: Record<DocumentStatus, string> = {
  uploaded: "Subido",
  preprocessing: "Preprocesando",
  illegible: "Ilegible – reescanear",
  split: "Dividido",
  queued: "En cola",
  extracting: "Extrayendo",
  extracted: "Extraído",
  in_review: "En revisión",
  validated: "Validado",
  exported: "Exportado",
  enriching: "Enriqueciendo",
  enriched: "Enriquecido",
  loading_erp: "Cargando en ERP",
  loaded: "Cargado en ERP",
  failed: "Error",
};

const docType: Record<DocType, string> = {
  albaran: "Albarán",
  factura: "Factura",
  factura_rectificativa: "Factura rectificativa",
  pedido: "Pedido",
  presupuesto: "Presupuesto",
  otro: "Otro",
};

const albaranSubtype: Record<AlbaranSubtype, { label: string; description: string }> = {
  A: { label: "A · Material (impreso)", description: "Albarán de material impreso por el ERP del proveedor" },
  B: { label: "B · Manuscrito", description: "Albarán manuscrito de talonario" },
  S: { label: "S · Servicio", description: "Servicio contratado por Acme (alquiler con operador, grúa, transporte)" },
  C: { label: "C · Transporte del proveedor", description: "Transporte a cargo del proveedor; Acme solo es consignatario" },
};

const phase: Record<UserPhaseId, string> = {
  upload: "Subir",
  extract: "Extraer",
  enrich: "Enriquecer",
  erp_load: "Cargar en ERP",
};

const role: Record<UserRole, string> = {
  admin: "Administrador",
  operator: "Operador",
};

const dataResidency: Record<DataResidency, string> = {
  local: "Local (no sale de la red)",
  eu: "Unión Europea",
  non_eu: "Fuera de la UE",
};

const extractorKind: Record<ExtractorKind, string> = {
  llm: "Modelo de visión",
  two_stage: "Local en dos pasos (transcripción + modelo)",
  llamaparse: "LlamaParse Extract",
};

const extractorBlocker: Record<ExtractorPolicyCode, string> = {
  not_found: "No existe",
  disabled: "Desactivado",
  residency_not_allowed: "No permitido por la política de residencia de datos",
  missing_api_key: "Falta la clave de API en el servidor",
};

const scanQuality: Record<ScanQuality, string> = {
  original: "Original",
  rescan: "Reescaneo",
};

const goldSplit: Record<GoldSplit, string> = {
  dev: "Desarrollo",
  test: "Test",
};

const unit: Record<NormalizedUnit, string> = {
  unit: "Unidad",
  meter: "Metro",
  square_meter: "Metro cuadrado",
  cubic_meter: "Metro cúbico",
  kilogram: "Kilogramo",
  tonne: "Tonelada",
  liter: "Litro",
  hour: "Hora",
  day: "Jornada",
  trip: "Viaje",
  haul: "Porte",
  roll: "Rollo",
  box: "Caja",
  bag: "Saco",
  pallet: "Palé",
  set: "Juego",
  other: "Otra",
};

const readability: Record<ReadabilityStatus, string> = {
  legible: "Legible",
  partially_legible: "Parcialmente legible",
  illegible: "Ilegible",
};

const issueSeverity: Record<IssueSeverity, string> = {
  error: "Error",
  warning: "Aviso",
  info: "Información",
};

/** Messages for validation issues. {placeholders} are filled from the issue's params. */
const validationIssue: Record<IssueCode, string> = {
  illegible: "El documento no se puede leer. Hay que reescanearlo.",
  partially_legible: "Hay partes del documento que no se pueden leer.",
  multiple_documents: "El archivo parece contener {count} documentos distintos.",
  supplier_is_own_company: "Se ha descartado un dato de Acme que aparecía como proveedor.",
  supplier_missing: "No se ha encontrado el proveedor.",
  tax_id_invalid: "El NIF no es válido (el dígito de control no coincide). Revísalo.",
  subtype_missing: "No se ha podido determinar el subtipo del albarán.",
  subtype_c_hired_by_own_company:
    "Marcado como transporte del proveedor (C), pero el transporte lo contrata Acme: probablemente es un servicio (S).",
  transport_missing: "Falta la información del transporte.",
  order_number_moved_to_requester: "En el campo de pedido figuraba un nombre; se ha guardado como solicitante.",
  order_number_pattern_mismatch: "El número de pedido no sigue el formato esperado ({pattern}).",
  obra_pattern_mismatch: "El código de obra no sigue el formato esperado ({pattern}).",
  date_in_future: "La fecha es posterior a hoy.",
  date_too_old: "La fecha tiene más de {years} años.",
  no_lines: "No se han encontrado líneas.",
  line_missing_quantity: "Falta la cantidad de la línea.",
  line_missing_unit: "{count} líneas sin unidad (líneas {lines}).",
  line_amount_mismatch: "El importe de la línea no cuadra con cantidad × precio − descuento (esperado {expected}).",
  net_amount_mismatch: "La suma de las líneas no coincide con el neto (suma {expected}).",
  missing_evidence: "El valor no tiene texto de origen que lo respalde.",
  value_not_in_evidence: "El valor no coincide con el texto de origen.",
};

/** Why a document was sent to "Ilegible – reescanear" before extraction. */
const illegibleReason: Record<IllegibleCode, string> = {
  blank: "Las páginas están en blanco o el contenido se ha perdido en el escaneo.",
  low_legibility: "El contenido no se puede leer con fiabilidad.",
};

/** Why a document ended in "Error". Shown instead of any technical message. */
const documentError: Record<DocumentErrorCode, string> = {
  file_missing: "No se encuentra el archivo original. Vuelve a subirlo.",
  file_changed: "El archivo almacenado no coincide con el que se subió. Vuelve a subirlo.",
  render_unknown_type: "No se reconoce el tipo de archivo.",
  render_unsupported_type: "Este tipo de archivo no se admite.",
  render_too_many_pages: "El archivo tiene demasiadas páginas.",
  render_unreadable: "El archivo está dañado o no se puede abrir.",
  no_pages: "El documento no tiene páginas que procesar.",
  no_extractor: "No hay ningún extractor configurado.",
  extractor_not_found: "El extractor elegido ya no existe.",
  extractor_disabled: "El extractor elegido está desactivado.",
  extractor_residency_not_allowed: "La política de residencia de datos no permite usar este extractor.",
  extractor_missing_api_key: "Falta la clave del extractor en el servidor.",
  unsupported_doc_type: "Este tipo de documento todavía no se puede extraer.",
  model_configuration: "El extractor no está bien configurado (revisa la clave en el servidor).",
  model_unsupported_input: "El documento no se puede procesar con este extractor.",
  model_rate_limited: "El proveedor del modelo ha limitado las peticiones. Inténtalo más tarde.",
  model_timeout: "El modelo ha tardado demasiado en responder.",
  model_provider_error: "El proveedor del modelo ha devuelto un error.",
  model_refusal: "El modelo ha rechazado procesar el documento.",
  model_truncated: "La respuesta del modelo se ha cortado antes de terminar.",
  model_invalid_output: "La respuesta del modelo no tenía el formato esperado.",
  worker_lost: "El proceso se interrumpió varias veces sin terminar.",
  unexpected: "Ha ocurrido un error inesperado al procesar el documento.",
};

const extractionError: Record<ExtractionErrorCode, string> = {
  configuration: "El extractor no está bien configurado.",
  unsupported_input: "El documento no se puede procesar con este extractor.",
  rate_limited: "El proveedor del modelo ha limitado las peticiones. Se reintentará.",
  timeout: "El modelo ha tardado demasiado en responder. Se reintentará.",
  provider_error: "El proveedor del modelo ha devuelto un error.",
  refusal: "El modelo ha rechazado procesar el documento.",
  truncated: "La respuesta del modelo se ha cortado antes de terminar.",
  invalid_output: "La respuesta del modelo no tenía el formato esperado.",
};

export const es = {
  app: {
    name: "Ingesta",
    tagline: "Extracción de documentos de proveedores",
    company: "Acme",
  },
  common: {
    comingSoon: "Próximamente",
    loading: "Cargando…",
    retry: "Reintentar",
    yes: "Sí",
    no: "No",
    none: "Ninguno",
    notSet: "Sin definir",
    /** "página 2" or "páginas 2, 3". */
    pages: (numbers: readonly number[]) => `${numbers.length === 1 ? "página" : "páginas"} ${numbers.join(", ")}`,
  },
  nav: {
    label: "Navegación principal",
    home: "Inicio",
    upload: "Carga de documentos",
    settings: "Ajustes",
  },
  auth: {
    title: "Iniciar sesión",
    email: "Correo electrónico",
    password: "Contraseña",
    submit: "Iniciar sesión",
    submitting: "Iniciando sesión…",
    inviteOnly: "El acceso es solo por invitación. Si necesitas una cuenta, pídesela a un administrador.",
    signOut: "Cerrar sesión",
    errors: {
      invalidInput: "Escribe un correo electrónico válido y tu contraseña.",
      invalidCredentials: "El correo o la contraseña no son correctos.",
      unavailable: "No se ha podido iniciar sesión. Inténtalo de nuevo en unos minutos.",
    },
    denied: {
      title: "Acceso desactivado",
      body: "Tu cuenta existe, pero no tiene acceso a Ingesta. Pide a un administrador que la active.",
    },
  },
  errors: {
    title: "Se ha producido un error",
    body: "No se ha podido cargar esta página. Puedes reintentarlo; si el problema continúa, avisa a un administrador.",
    notFoundTitle: "Página no encontrada",
    notFoundBody: "La página que buscas no existe o se ha movido.",
    backHome: "Volver a Inicio",
  },
  home: {
    title: "Inicio",
    subtitle: "Resumen de la actividad y últimos documentos",
    uploadCta: "Subir documentos",
    emptyTitle: "Todavía no hay documentos",
    emptyBody: "Sube los primeros albaranes para empezar a extraer sus datos.",
  },
  upload: {
    title: "Carga de documentos",
    subtitle: "Sube los documentos, revisa los datos extraídos y expórtalos",
    stepperLabel: "Fases del proceso",
    notReadyTitle: "La subida de documentos aún no está disponible",
    notReadyBody: "Esta zona se activará cuando esté lista la extracción.",
  },
  settings: {
    title: "Ajustes",
    subtitle: "Extractores, política de datos, umbrales y entidades de Acme",
    readOnly: "Estos valores son de solo lectura por ahora.",
    extractors: {
      title: "Extractores",
      empty: "No hay ningún extractor configurado. Define uno en el servidor (variables LLM_*) para poder extraer.",
      defaultBadge: "Por defecto",
      secondaryBadge: "Segundo (consenso)",
      available: "Disponible",
      model: "Modelo",
    },
    residency: {
      title: "Residencia de datos",
      allowed: "Dónde se pueden procesar los documentos",
      envCap: "Límite fijado en el servidor",
      envCapNone: "Sin límite adicional",
    },
    consensus: {
      title: "Consenso entre dos extractores",
      enabled: "Activado",
      disabled: "Desactivado",
    },
    confidence: {
      title: "Umbrales de confianza",
      high: "Alta (verde) a partir de",
      medium: "Media (ámbar) a partir de",
    },
    validation: {
      title: "Validación",
      amountTolerance: "Tolerancia en importes",
      vatRates: "Tipos de IVA válidos",
      maxAge: "Antigüedad máxima del documento",
      years: "años",
    },
    patterns: {
      title: "Formatos",
      orderNumber: "Número de pedido de Acme",
      obra: "Código de obra",
    },
    preprocess: {
      title: "Preproceso",
      renderDpi: "Resolución de las páginas",
      legibility: "Umbral de legibilidad",
      split: "Dividir PDF con varios albaranes",
    },
    gold: {
      title: "Conjunto de referencia (gold)",
      testFrom: "Van al conjunto de test los documentos con fecha desde",
    },
    entities: {
      title: "Entidades de Acme",
      help: "Su NIF nunca se acepta como NIF del proveedor.",
      name: "Nombre",
      nif: "NIF",
      empty: "No hay entidades registradas.",
    },
  },
  status,
  docType,
  albaranSubtype,
  phase,
  role,
  dataResidency,
  extractorKind,
  extractorBlocker,
  scanQuality,
  goldSplit,
  unit,
  readability,
  issueSeverity,
  validationIssue,
  illegibleReason,
  documentError,
  extractionError,
} as const;

export type Dictionary = typeof es;
