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
  PipelineStageId,
  ScanQuality,
  UserRole,
} from "@/lib/domain/document";
import type { ExtractorPolicyCode } from "@/lib/config/extractors";
import type { ExtractorKind } from "@/lib/config/settings";
import type { UserPhaseId } from "@/lib/pipeline/phases";
import type { IssueCode, IssueSeverity } from "@/lib/extraction/issues";
import type { AlbaranHeaderField, NormalizedUnit, ReadabilityStatus } from "@/lib/extraction/schema/albaran";
import type { ExtractionErrorCode } from "@/lib/extraction/types";
import type { StatusGroup } from "@/lib/documents/status-groups";
import type { DocumentErrorCode } from "@/lib/pipeline/errors";
import type { FileType } from "@/lib/preprocess/file-type";
import type { IllegibleCode } from "@/lib/preprocess/preprocess";
import type { LineCell, TransportField } from "@/lib/review/reviewed";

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

/** Where a document is in the pipeline (finer than the four phases users start). */
const stage: Record<PipelineStageId, string> = {
  upload: "Subida",
  preprocess: "Preproceso",
  extract: "Extracción",
  enrich: "Enriquecimiento",
  erp_load: "Carga en ERP",
};

const statusGroup: Record<StatusGroup, string> = {
  working: "En proceso",
  review: "Por revisar",
  validated: "Validados",
  exported: "Exportados",
  illegible: "Ilegibles",
  failed: "Con error",
};

/** Short names of the formats a file can have. */
const fileType: Record<FileType, string> = {
  pdf: "PDF",
  jpeg: "JPG",
  png: "PNG",
  tiff: "TIFF",
  heic: "HEIC",
  webp: "WebP",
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

/** Names of the extracted fields, complete enough to stand alone in a list of issues. */
const headerField: Record<AlbaranHeaderField, string> = {
  supplierName: "Proveedor",
  supplierTaxId: "NIF del proveedor",
  customerName: "Cliente",
  customerTaxId: "NIF del cliente",
  albaranNumber: "Número de albarán",
  issueDate: "Fecha del albarán",
  deliveryDate: "Fecha de entrega",
  orderNumber: "Número de pedido",
  requester: "Solicitante",
  obra: "Obra",
  deliveryLocation: "Lugar de entrega",
  netAmount: "Importe neto",
  totalAmount: "Total con IVA",
};

const transportField: Record<TransportField, string> = {
  hiredBy: "Contratante",
  hiredByTaxId: "NIF del contratante",
  sender: "Remitente",
  consignee: "Consignatario",
  carrier: "Transportista",
  carrierTaxId: "NIF del transportista",
  referencedAlbaranes: "Albaranes citados",
  loadingDate: "Fecha de carga",
  unloadingDate: "Fecha de descarga",
  destination: "Destino",
  weightKg: "Peso (kg)",
  packages: "Bultos",
  goodsDescription: "Mercancía",
};

/** Names of the cells of a line. */
const lineCell: Record<LineCell, string> = {
  supplierArticleCode: "Código",
  description: "Descripción",
  quantity: "Cantidad",
  unitAsWritten: "Unidad escrita",
  unit: "Unidad",
  unitPrice: "Precio",
  discountPercent: "Dto. %",
  lineAmount: "Importe",
  serviceDate: "Fecha",
};

/** Shorter headings for the narrow columns of the lines table; the full name is the tooltip. */
const lineCellHeading: Partial<Record<LineCell, string>> = {
  quantity: "Cant.",
  unitAsWritten: "Ud. escrita",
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
    /** Shown in a table cell that has no value. */
    noValue: "—",
    save: "Guardar cambios",
    saving: "Guardando…",
    cancel: "Cancelar",
    add: "Añadir",
    edit: "Editar",
    remove: "Eliminar",
    close: "Cerrar",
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
    subtitle: "Estado de los documentos y últimos movimientos",
    uploadCta: "Subir documentos",
    trackLabel: "Documentos por estado",
    allDocuments: "Todos",
    figures: {
      label: "Cifras",
      today: "Procesados hoy",
      week: "Esta semana",
      confidence: "Confianza media",
      cost: "Coste estimado del mes",
    },
    emptyTitle: "Todavía no hay documentos",
    emptyBody: "Sube los primeros albaranes para empezar a extraer sus datos.",
    noResultsTitle: "Ningún documento coincide con los filtros",
    noResultsBody: "Quita algún filtro para ver más documentos.",
  },
  documents: {
    tableLabel: "Documentos",
    columns: {
      file: "Archivo",
      type: "Tipo",
      supplier: "Proveedor",
      number: "Número",
      total: "Total",
      created: "Creado",
      status: "Estado",
      phase: "Fase",
      confidence: "Confianza",
      model: "Modelo",
      pages: "Páginas",
      cost: "Coste estimado",
    },
    /** Page range of a document that was split out of a merged file. */
    pagesOfFile: (start: number, end: number) => (start === end ? `pág. ${start}` : `págs. ${start}–${end}`),
    count: (total: number) => (total === 1 ? "1 documento" : `${total} documentos`),
    retry: "Reintentar",
    retrying: "Reintentando…",
    retried: "El documento ha vuelto a la cola.",
    retryFailed: "No se ha podido reintentar. Inténtalo de nuevo.",
    retryNotNeeded: "Este documento ya no está en error.",
    filters: {
      label: "Filtros",
      search: "Buscar",
      searchPlaceholder: "Archivo, proveedor o número",
      status: "Estado",
      allStatuses: "Todos los estados",
      type: "Tipo",
      allTypes: "Todos los tipos",
      supplier: "Proveedor",
      supplierPlaceholder: "Nombre o NIF",
      from: "Desde",
      to: "Hasta",
      apply: "Filtrar",
      clear: "Quitar filtros",
    },
    pagination: {
      label: "Páginas de resultados",
      previous: "Anterior",
      next: "Siguiente",
      position: (page: number, pages: number) => `Página ${page} de ${pages}`,
    },
  },
  upload: {
    title: "Carga de documentos",
    subtitle: "Sube documentos, revisa los datos extraídos y expórtalos",
    stepperLabel: "Fases del proceso",
    drop: {
      title: "Arrastra aquí los documentos",
      active: "Suelta los archivos para añadirlos",
      browse: "Elegir archivos",
      hint: "PDF, JPG, PNG, TIFF o HEIC. Hasta 50 MB por archivo.",
    },
    files: {
      label: "Archivos seleccionados",
      name: "Archivo",
      type: "Formato",
      size: "Tamaño",
      state: "Estado",
      remove: (name: string) => `Quitar ${name}`,
      removeAll: "Quitar todos",
      pageCountNote: "El número de páginas se conoce cuando termina el preproceso.",
    },
    fileState: {
      checking: "Comprobando…",
      ready: "Listo para subir",
      uploading: "Subiendo…",
      uploaded: "Subido",
      failed: "No se ha podido subir",
    },
    rejected: {
      unknownType: "Formato no admitido",
      tooLarge: "Supera los 50 MB",
      empty: "El archivo está vacío",
    },
    duplicateOf: (filename: string, date: string) =>
      `Mismo contenido que «${filename}», subido el ${date}. Puedes subirlo igualmente.`,
    duplicateInSelection: "Mismo contenido que otro archivo de esta selección.",
    options: {
      docType: "Tipo de documento",
      autoDetect: "Detectar automáticamente",
      extractor: "Extractor",
      defaultExtractor: (label: string) => `Por defecto: ${label}`,
      label: "Nombre del lote (opcional)",
      labelPlaceholder: "Por ejemplo, Albaranes de julio",
    },
    noExtractor: "No hay ningún extractor disponible. Un administrador debe configurarlo en Ajustes antes de extraer.",
    submit: (count: number) => (count === 1 ? "Extraer 1 documento" : `Extraer ${count} documentos`),
    submitting: "Subiendo…",
    errors: {
      invalidFiles: "La selección de archivos no es válida.",
      storage: "No se ha podido preparar la subida. Inténtalo de nuevo.",
      register: "Los archivos se han subido, pero no se han podido registrar. Inténtalo de nuevo.",
      someFailed: (count: number) =>
        count === 1
          ? "Un archivo no se ha podido subir. Vuelve a intentarlo o quítalo para continuar."
          : `${count} archivos no se han podido subir. Vuelve a intentarlo o quítalos para continuar.`,
    },
    batch: {
      untitled: "Lote sin nombre",
      uploadedAt: (date: string) => `Subido el ${date}`,
      progress: (done: number, total: number) => `${done} de ${total} terminados`,
      cost: "Coste estimado del lote",
      costPending: "Se calcula al terminar la extracción",
      uploadMore: "Subir más documentos",
      notFoundTitle: "Este lote no existe",
      notFoundBody: "Puede que el enlace esté incompleto.",
      empty: "Este lote no tiene documentos.",
    },
  },
  review: {
    title: "Revisión",
    back: "Volver a Inicio",
    backToBatch: "Volver al lote",
    notFoundTitle: "Este documento no existe",
    notFoundBody: "Puede que se haya eliminado o que el enlace esté incompleto.",
    illegibleReason: "Por qué no se puede leer",
    illegibleNext: "Reescanea el original con más calidad y súbelo de nuevo.",
    error: "Qué ha fallado",
    working: "El documento se está procesando. Esta página se actualiza sola.",
    noData: "Este documento no tiene datos extraídos.",
    resize: "Cambiar el ancho de los paneles",
    saveState: {
      saved: "Guardado",
      saving: "Guardando…",
    },
    readOnly: {
      validatedBy: (who: string, when: string) => `Validado por ${who} el ${when}.`,
      validated: (when: string) => `Validado el ${when}.`,
      locked: "Para corregirlo hay que reabrir la revisión.",
      overrideReason: "Se validó con errores pendientes. Motivo:",
      reopen: "Reabrir revisión",
      reopened: "La revisión se ha reabierto.",
    },
    viewer: {
      label: "Documento original",
      page: (page: number, pages: number) => `Página ${page} de ${pages}`,
      previous: "Página anterior",
      next: "Página siguiente",
      zoomIn: "Ampliar",
      zoomOut: "Reducir",
      fit: "Ajustar al ancho",
      rotate: "Girar 90°",
      imageAlt: (page: number) => `Página ${page} del documento`,
      noPages: "Este documento todavía no tiene imágenes de página.",
      blank: "Página en blanco",
      rotationUncertain: "No se ha podido comprobar la orientación de esta página.",
      loadFailed: "No se ha podido cargar la imagen.",
      regions: "Datos localizados en la página",
    },
    source: {
      label: "Texto de origen",
      hint: "Selecciona un campo para ver de dónde se ha leído.",
      none: "Sin texto de origen.",
      page: (page: number) => `pág. ${page}`,
      byPerson: "Valor escrito por una persona.",
      notLocated: "No se ha podido localizar en la página.",
      lineLabel: (line: number) => `Línea ${line}`,
    },
    form: {
      label: "Datos extraídos",
      onlyToCheck: "Solo campos a revisar",
      nothingToCheck: "No queda ningún campo por revisar.",
      edited: "Editado",
      confidence: (value: string) => `Confianza ${value}`,
      absent: "No figura",
      invalidDate: "Fecha no válida. Escríbela como dd/mm/aaaa.",
      invalidNumber: "Número no válido.",
      invalidCurrency: "Usa el código de tres letras, por ejemplo EUR.",
      listHint: "Separados por comas",
      sections: {
        document: "Documento",
        supplier: "Proveedor",
        customer: "Cliente",
        references: "Referencias",
        amounts: "Importes",
        lines: "Líneas",
        transport: "Transporte",
        notes: "Notas del extractor",
        history: "Historial de correcciones",
      },
      subtype: "Subtipo",
      subtypeUnknown: "Sin determinar",
      readability: "Legibilidad",
      currency: "Moneda",
      extraction: "Extracción",
      extractionInfo: (version: number, label: string, date: string) => `Versión ${version}, ${label}, ${date}`,
      subtypeReason: "Motivo del subtipo",
      readabilityReason: "Legibilidad",
    },
    lines: {
      add: "Añadir línea",
      remove: (line: number) => `Eliminar la línea ${line}`,
      none: "Sin líneas.",
      removed: (count: number) =>
        count === 1 ? "Se ha eliminado 1 línea de las que leyó el extractor." : `Se han eliminado ${count} líneas de las que leyó el extractor.`,
      added: "Línea añadida a mano",
      number: "N.º",
      count: (count: number) => (count === 1 ? "1 línea" : `${count} líneas`),
    },
    transport: {
      add: "Añadir datos de transporte",
      remove: "Quitar datos de transporte",
    },
    validation: {
      title: "Validaciones",
      none: "Sin avisos.",
      errors: (count: number) => (count === 1 ? "1 error" : `${count} errores`),
      warnings: (count: number) => (count === 1 ? "1 aviso" : `${count} avisos`),
      wholeDocument: "Documento",
      line: (line: number, field?: string) => (field ? `Línea ${line}, ${field.toLowerCase()}` : `Línea ${line}`),
    },
    actions: {
      validate: "Validar",
      validateNext: "Validar y siguiente",
      validating: "Validando…",
      validateShortcut: "Ctrl + Intro",
      validated: "Documento validado.",
      blockedTitle: "Quedan errores sin resolver",
      blockedBody: "Puedes volver y corregirlos, o validar igualmente indicando el motivo. El motivo queda registrado.",
      reason: "Motivo",
      validateAnyway: "Validar con errores",
      more: "Más acciones",
      reextract: "Re-extraer",
      reextractTitle: "Extraer de nuevo",
      reextractBody:
        "Se crea una versión nueva con el extractor elegido. La versión actual y sus correcciones se conservan y se pueden comparar, pero las correcciones no pasan a la versión nueva.",
      extractor: "Extractor",
      defaultExtractor: "Extractor por defecto",
      reextractConfirm: "Extraer de nuevo",
      reextractQueued: "El documento ha vuelto a la cola de extracción.",
      changeType: "Cambiar tipo de documento",
      changeTypeBody: "El documento se extrae de nuevo como el tipo elegido.",
      changeTypeUnsupported:
        "Por ahora solo se extraen albaranes. Con otro tipo, el documento quedará en «Error» hasta que su extracción esté disponible.",
      docType: "Tipo de documento",
      changeTypeConfirm: "Cambiar tipo",
      typeChanged: "Tipo de documento cambiado.",
      compare: "Comparar versiones",
      export: "Exportar",
      continueEnrich: "Continuar a Enriquecer",
      forceExtract: "Extraer de todos modos",
      forceTitle: "Extraer un documento ilegible",
      forceBody:
        "El documento se enviará al extractor aunque no haya superado el control de legibilidad. Lo que no se pueda leer quedará vacío. Indica el motivo; queda registrado.",
      forceAdminOnly: "Un administrador puede enviarlo a extracción de todos modos.",
      forced: "El documento se ha enviado a extracción.",
    },
    gold: {
      label: "Conjunto gold",
      hint: "Los documentos validados del conjunto gold sirven para medir los extractores.",
      split: "Partición",
      unassigned: "Sin asignar",
      saved: "Conjunto gold actualizado.",
    },
    versions: {
      title: "Comparar versiones",
      current: (version: number) => `Versión ${version} (actual)`,
      version: (version: number) => `Versión ${version}`,
      option: (version: number, label: string, date: string) => `Versión ${version}, ${label}, ${date}`,
      compareWith: "Comparar con",
      loading: "Cargando la versión…",
      same: "Las dos versiones coinciden en todos los campos.",
      differences: (count: number) => (count === 1 ? "1 diferencia" : `${count} diferencias`),
      field: "Campo",
      onlyHere: "Solo en esta versión",
      use: (version: number) => `Usar la versión ${version}`,
      used: "Se ha cambiado la versión del documento.",
    },
    queue: {
      label: "Documentos del lote",
      position: (index: number, total: number) => `${index} de ${total}`,
      previous: "Documento anterior",
      next: "Documento siguiente",
      show: "Mostrar la lista del lote",
      hide: "Ocultar la lista del lote",
    },
    history: {
      none: "Todavía no hay correcciones.",
      entry: (who: string, when: string) => `${who}, ${when}`,
      unknownAuthor: "Usuario eliminado",
      change: (from: string, to: string) => `de «${from}» a «${to}»`,
      empty: "vacío",
      lineAdded: "Línea añadida",
      lineRemoved: "Línea eliminada",
      removedLine: "Línea eliminada",
      transportAdded: "Datos de transporte añadidos",
      transportRemoved: "Datos de transporte quitados",
    },
    errors: {
      notFound: "El documento ya no existe.",
      notEditable: "El documento ha cambiado de estado y ya no se puede modificar aquí. Recarga la página.",
      invalidValue: "El valor no es válido para este campo.",
      supplierIsOwnCompany: "Acme no puede figurar como proveedor de un documento.",
      conflict: "Otra persona está corrigiendo este documento a la vez. Recarga la página.",
      saveFailed: "No se ha podido guardar la corrección. Inténtalo de nuevo.",
      reasonRequired: "Escribe el motivo (al menos 5 caracteres).",
      forbidden: "Esta acción es solo para administradores.",
      actionFailed: "No se ha podido completar la acción. Inténtalo de nuevo.",
    },
  },
  settings: {
    title: "Ajustes",
    subtitle: "Extractores, política de datos, umbrales y entidades de Acme",
    readOnly: "Solo los administradores pueden cambiar los ajustes. Puedes consultarlos.",
    saved: "Ajustes guardados.",
    discard: "Descartar cambios",
    unsaved: "Hay cambios sin guardar.",
    extractors: {
      title: "Extractores",
      help: "Modelos que leen los documentos. Las claves viven en el servidor: aquí solo se indica el nombre de la variable que las contiene.",
      empty: "No hay ningún extractor. Añade uno o define las variables LLM_* en el servidor.",
      fromServer: "Definido en el servidor",
      unsaved: "Sin guardar",
      available: "Disponible",
      add: "Añadir extractor",
      default: "Extractor por defecto",
      defaultFromServer: (label: string) => `El del servidor: ${label}`,
    },
    test: {
      run: "Probar conexión",
      running: "Probando…",
      success: (model: string, milliseconds: number) => `Conexión correcta. Ha respondido ${model} en ${(milliseconds / 1000).toFixed(1).replace(".", ",")} s.`,
      notTestable: "Este tipo de extractor todavía no se puede probar desde aquí.",
      failures: {
        auth: "El proveedor ha rechazado la clave. Revisa la variable de la clave en el servidor.",
        bad_request: "El proveedor ha rechazado la petición. Revisa el nombre del modelo.",
        rate_limited: "El proveedor ha limitado las peticiones. Inténtalo en unos minutos.",
        timeout: "El proveedor no ha respondido a tiempo.",
        server: "El proveedor ha devuelto un error interno.",
        network: "No se ha podido conectar con el proveedor. Revisa la URL.",
      },
    },
    profile: {
      addTitle: "Añadir extractor",
      editTitle: "Editar extractor",
      description: "Los cambios se aplican al guardar los ajustes.",
      id: "Identificador",
      idHint: "Minúsculas, números y guiones. No se puede cambiar después.",
      idTaken: "Ya existe un extractor con este identificador.",
      label: "Nombre",
      provider: "Proveedor",
      model: "Modelo",
      modelHint: "Tal como lo nombra el proveedor.",
      baseUrl: "URL del servicio (opcional)",
      baseUrlHint: "Para modelos locales o servicios compatibles.",
      apiKeyEnv: "Variable de la clave",
      apiKeyEnvHint: "Nombre de la variable del servidor, no la clave. Debe terminar en _API_KEY.",
      residency: "Dónde procesa los datos",
      residencyHint: "Se comprueba contra la política de residencia.",
      effort: "Esfuerzo de razonamiento",
      effortDefault: "El del modelo",
      priceIn: "Precio de entrada por millón de tokens",
      priceOut: "Precio de salida por millón de tokens",
      priceHint: "Solo para estimar costes.",
      currency: "Moneda de los precios",
      enabled: "Activo",
      apply: "Aplicar",
    },
    provider: {
      anthropic: "Anthropic (Claude)",
      gemini: "Google (Gemini)",
      openai_compatible: "Compatible con OpenAI (local u otros)",
    },
    effort: {
      minimal: "Mínimo",
      low: "Bajo",
      medium: "Medio",
      high: "Alto",
      xhigh: "Muy alto",
      max: "Máximo",
    },
    residency: {
      title: "Residencia de datos",
      help: "Dónde se pueden procesar los documentos. Un extractor fuera de estos lugares no se ejecuta.",
      blockedByServer: "No permitido por el servidor",
    },
    preprocess: {
      title: "Preproceso",
      help: "Lo que se hace con cada archivo antes de extraer.",
      renderDpi: "Resolución de las páginas (ppp)",
      renderDpiHint: "Entre 150 y 400.",
      legibility: "Umbral de legibilidad",
      legibilityHint: "De 0 a 1. Por debajo, el documento va a «Ilegible – reescanear».",
      split: "Dividir los PDF que contienen varios albaranes",
      fixRotation: "Enderezar las páginas escaneadas de lado o del revés",
      wordReader: "Marcar en la página de dónde se ha leído cada dato",
      wordReaderHint: "Se reconoce el texto impreso en el propio servidor; el documento no se envía a ningún sitio. No funciona con texto manuscrito.",
      analyzer: "Modelo que inspecciona las páginas",
      analyzerHint: "Decide la orientación, la legibilidad y el tipo de documento.",
      analyzerSame: "El mismo que extrae",
    },
    confidence: {
      title: "Umbrales de confianza",
      help: "Colores con los que se marca cada dato extraído.",
      high: "Verde a partir de",
      medium: "Ámbar a partir de",
    },
    validation: {
      title: "Validación",
      help: "Comprobaciones que se hacen después de extraer.",
      amountTolerance: "Tolerancia en importes",
      amountToleranceHint: "Diferencia admitida al cuadrar importes, en la moneda del documento.",
      maxAge: "Antigüedad máxima del documento (años)",
      vatRates: "Tipos de IVA válidos",
      vatRatesHint: "En porcentaje, separados por espacios.",
    },
    patterns: {
      title: "Formatos",
      help: "Expresiones regulares con las que se comprueban los datos de Acme.",
      orderNumber: "Número de pedido de Acme",
      obra: "Código de obra",
    },
    gold: {
      title: "Conjunto de referencia",
      help: "Los documentos validados que se usan para medir a los extractores.",
      testFrom: "Van al conjunto de test los documentos con fecha desde",
    },
    entities: {
      title: "Entidades de Acme",
      help: "Su NIF nunca se acepta como NIF del proveedor. Estos cambios se guardan al momento.",
      empty: "No hay entidades registradas.",
      name: "Nombre",
      nif: "NIF",
      add: "Añadir entidad",
      added: "Entidad añadida.",
      activeLabel: (name: string) => `${name}: activa`,
      errors: {
        required: "Escribe el nombre y el NIF.",
        invalidNif: "El NIF no es válido: el dígito de control no coincide.",
        duplicate: "Ya existe una entidad con ese NIF.",
      },
    },
    errors: {
      forbidden: "Solo un administrador puede cambiar los ajustes.",
      invalid: "Hay valores que no son válidos. Revisa los campos marcados.",
      saveFailed: "No se han podido guardar los cambios. Inténtalo de nuevo.",
      invalidValue: "Valor no válido.",
      extractorId: "Usa minúsculas, números y guiones (máximo 40 caracteres).",
      apiKeyEnv: "Debe ser el nombre de una variable terminada en _API_KEY.",
      baseUrl: "No es una URL válida.",
      price: "Escribe un número, por ejemplo 4 o 0,10.",
      byField: {
        "extraction.defaultExtractor": "Elige un extractor que exista.",
        "extraction.secondaryExtractor": "El segundo extractor debe existir y ser distinto del principal.",
        "extraction.allowedDataResidency": "Debe quedar permitido al menos un lugar.",
        "preprocess.renderDpi": "Debe estar entre 150 y 400.",
        "preprocess.legibilityThreshold": "Debe estar entre 0 y 1.",
        "confidence.high": "Debe estar entre 0 y 1 y ser mayor que el umbral ámbar.",
        "confidence.medium": "Debe estar entre 0 y 1.",
        "validation.amountTolerance": "Escribe un número, por ejemplo 0,02.",
        "validation.validVatRates": "Escribe porcentajes entre 0 y 100.",
        "validation.maxDocumentAgeYears": "Debe estar entre 1 y 50.",
        "patterns.orderNumber": "No es una expresión regular válida.",
        "patterns.obra": "No es una expresión regular válida.",
        "gold.testSplitFrom": "No es una fecha válida.",
      },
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
  stage,
  statusGroup,
  fileType,
  unit,
  headerField,
  transportField,
  lineCell,
  lineCellHeading,
  readability,
  issueSeverity,
  validationIssue,
  illegibleReason,
  documentError,
  extractionError,
} as const;

export type Dictionary = typeof es;
