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
} as const;

export type Dictionary = typeof es;
