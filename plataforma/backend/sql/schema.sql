-- Esquema del Centro de datos Asignatura Big Data: caso Cordillera Retail.
-- Es idempotente: el backend lo ejecuta en cada arranque.

-- ---------------------------------------------------------------------------
-- Maestros (datos de referencia, limpios y tipados)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proveedores (
    id_proveedor       TEXT PRIMARY KEY,
    nombre_proveedor   TEXT NOT NULL,
    pais               TEXT,
    plazo_entrega_dias INTEGER
);

CREATE TABLE IF NOT EXISTS productos (
    id_producto     TEXT PRIMARY KEY,
    nombre_producto TEXT    NOT NULL,
    categoria       TEXT    NOT NULL,
    marca           TEXT,
    presentacion    TEXT,
    perecible       CHAR(1) NOT NULL,
    precio_lista    INTEGER NOT NULL,
    costo_unitario  INTEGER NOT NULL,
    id_proveedor    TEXT
);

CREATE TABLE IF NOT EXISTS tiendas (
    id_tienda        TEXT PRIMARY KEY,
    nombre_tienda    TEXT NOT NULL,
    formato          TEXT NOT NULL,
    comuna           TEXT,
    region           TEXT,
    fecha_apertura   DATE,
    metros_cuadrados INTEGER,
    canal            TEXT NOT NULL
);

-- Contiene datos personales sintéticos: sirve para la práctica de gobierno de datos
CREATE TABLE IF NOT EXISTS clientes (
    id_cliente            TEXT PRIMARY KEY,
    rut                   TEXT,
    nombre                TEXT,
    apellido              TEXT,
    email                 TEXT,
    telefono              TEXT,
    comuna                TEXT,
    fecha_registro        DATE,
    segmento_fidelizacion TEXT
);

CREATE TABLE IF NOT EXISTS parametros_stock (
    id_tienda               TEXT NOT NULL,
    id_producto             TEXT NOT NULL,
    demanda_diaria_estimada NUMERIC(10,3) NOT NULL,
    punto_reorden           INTEGER NOT NULL,
    stock_objetivo          INTEGER NOT NULL,
    plazo_entrega_dias      INTEGER NOT NULL,
    PRIMARY KEY (id_tienda, id_producto)
);

-- Stock con el que termina el histórico: el streaming continúa desde aquí
CREATE TABLE IF NOT EXISTS stock_inicial (
    id_tienda   TEXT    NOT NULL,
    id_producto TEXT    NOT NULL,
    stock       INTEGER NOT NULL,
    PRIMARY KEY (id_tienda, id_producto)
);

-- Estado vivo del stock durante el streaming (lo actualiza el simulador)
CREATE TABLE IF NOT EXISTS stock_actual (
    id_tienda      TEXT        NOT NULL,
    id_producto    TEXT        NOT NULL,
    stock          INTEGER     NOT NULL,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id_tienda, id_producto)
);

-- ---------------------------------------------------------------------------
-- Actividad batch: datos tal como los entrega el sistema fuente.
-- Las columnas son TEXT a propósito: el sistema legado entrega fechas en dos formatos, precios con
-- símbolo, códigos de tienda inconsistentes, nulos y duplicados. Detectarlo es parte de la actividad.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fuente_archivos (
    archivo   TEXT PRIMARY KEY,
    dataset   TEXT        NOT NULL CHECK (dataset IN ('ventas', 'inventario', 'resenas')),
    -- estandar | legado (separador ; y encabezados en mayúsculas) | truncado (última línea incompleta)
    formato   TEXT        NOT NULL DEFAULT 'estandar' CHECK (formato IN ('estandar', 'legado', 'truncado')),
    agregado  BOOLEAN     NOT NULL DEFAULT FALSE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ventas_fuente (
    id              BIGSERIAL PRIMARY KEY,
    archivo         TEXT NOT NULL REFERENCES fuente_archivos (archivo) ON DELETE CASCADE,
    id_ticket       TEXT,
    id_linea        TEXT,
    fecha_hora      TEXT,
    id_tienda       TEXT,
    id_caja         TEXT,
    id_producto     TEXT,
    cantidad        TEXT,
    precio_unitario TEXT,
    descuento_pct   TEXT,
    id_cliente      TEXT,
    medio_pago      TEXT,
    canal           TEXT
);
CREATE INDEX IF NOT EXISTS ix_ventas_fuente_archivo ON ventas_fuente (archivo, id);

CREATE TABLE IF NOT EXISTS inventario_fuente (
    id                 BIGSERIAL PRIMARY KEY,
    archivo            TEXT NOT NULL REFERENCES fuente_archivos (archivo) ON DELETE CASCADE,
    fecha              TEXT,
    id_tienda          TEXT,
    id_producto        TEXT,
    stock_cierre       TEXT,
    unidades_repuestas TEXT,
    unidades_merma     TEXT
);
CREATE INDEX IF NOT EXISTS ix_inventario_fuente_archivo ON inventario_fuente (archivo, id);

-- Opiniones de clientes en texto libre (dato no estructurado)
CREATE TABLE IF NOT EXISTS resenas (
    id          BIGSERIAL PRIMARY KEY,
    archivo     TEXT NOT NULL REFERENCES fuente_archivos (archivo) ON DELETE CASCADE,
    id_resena   TEXT,
    fecha       TEXT,
    id_producto TEXT,
    id_tienda   TEXT,
    canal       TEXT,
    puntuacion  INTEGER,
    texto       TEXT
);
CREATE INDEX IF NOT EXISTS ix_resenas_archivo ON resenas (archivo, id);

-- ---------------------------------------------------------------------------
-- Actividad streaming: eventos del punto de venta y del inventario.
-- Sin restricciones a propósito: los eventos inválidos sirven para practicar las reglas de la Lambda.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS eventos_streaming (
    id               BIGSERIAL PRIMARY KEY,
    tipo_evento      TEXT        NOT NULL,     -- venta_pos | movimiento_inventario
    id_ticket        TEXT,
    id_linea         TEXT,
    id_tienda        TEXT,
    id_caja          INTEGER,
    id_producto      TEXT,
    cantidad         INTEGER,
    precio_unitario  INTEGER,
    descuento_pct    INTEGER,
    id_cliente       TEXT,
    medio_pago       TEXT,
    canal            TEXT,
    tipo_movimiento  TEXT,                     -- venta | reposicion | merma | quiebre | ajuste
    stock_resultante INTEGER,
    evento_utc       TIMESTAMPTZ NOT NULL,
    ingesta_utc      TIMESTAMPTZ NOT NULL DEFAULT now(),
    origen           TEXT        NOT NULL DEFAULT 'manual',
    publicado        BOOLEAN     NOT NULL DEFAULT FALSE,
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_eventos_tipo_fecha ON eventos_streaming (tipo_evento, evento_utc);
CREATE INDEX IF NOT EXISTS ix_eventos_tienda_prod ON eventos_streaming (id_tienda, id_producto);

CREATE TABLE IF NOT EXISTS exportaciones (
    id        BIGSERIAL PRIMARY KEY,
    dataset   TEXT        NOT NULL,
    formato   TEXT        NOT NULL,
    archivo   TEXT        NOT NULL,
    filas     INTEGER     NOT NULL,
    s3_uri    TEXT        NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS configuracion (
    clave TEXT PRIMARY KEY,
    valor JSONB NOT NULL
);

-- ---------------------------------------------------------------------------
-- Vistas para conectar Superset sin escribir consultas complejas (streaming, datos ya tipados)
-- ---------------------------------------------------------------------------

-- Último stock informado por tienda y producto (a partir de los movimientos de inventario)
CREATE OR REPLACE VIEW v_stock_ultimo AS
SELECT DISTINCT ON (e.id_tienda, e.id_producto)
       e.id_tienda, e.id_producto, e.stock_resultante AS stock, e.tipo_movimiento, e.evento_utc
FROM eventos_streaming e
WHERE e.tipo_evento = 'movimiento_inventario'
  AND e.stock_resultante >= 0
  AND e.id_producto IN (SELECT id_producto FROM productos)
  AND e.id_tienda IN (SELECT id_tienda FROM tiendas)
ORDER BY e.id_tienda, e.id_producto, e.evento_utc DESC, e.id DESC;

-- Productos que llegaron al punto de reorden o se agotaron
CREATE OR REPLACE VIEW v_stock_critico AS
SELECT u.id_tienda, t.nombre_tienda, u.id_producto, p.nombre_producto, p.categoria,
       u.stock, ps.punto_reorden, ps.stock_objetivo,
       CASE WHEN u.stock = 0 THEN 'Quiebre' ELSE 'Crítico' END AS estado,
       u.evento_utc
FROM v_stock_ultimo u
JOIN parametros_stock ps ON ps.id_tienda = u.id_tienda AND ps.id_producto = u.id_producto
JOIN productos p ON p.id_producto = u.id_producto
JOIN tiendas t ON t.id_tienda = u.id_tienda
WHERE u.stock <= ps.punto_reorden;

-- Ventas válidas, una fila por línea de ticket (descarta repetidas y registros inválidos)
CREATE OR REPLACE VIEW v_ventas_depuradas AS
WITH ordenadas AS (
    SELECT e.*,
           row_number() OVER (PARTITION BY e.id_linea ORDER BY e.ingesta_utc, e.id) AS posicion
    FROM eventos_streaming e
    WHERE e.tipo_evento = 'venta_pos'
      AND e.id_linea IS NOT NULL
      AND e.cantidad > 0
      AND e.precio_unitario > 0
      AND e.id_producto IN (SELECT id_producto FROM productos)
      AND e.id_tienda IN (SELECT id_tienda FROM tiendas)
)
SELECT id_linea, id_ticket, id_tienda, id_producto, cantidad, precio_unitario,
       COALESCE(descuento_pct, 0) AS descuento_pct,
       round(cantidad * precio_unitario * (100 - COALESCE(descuento_pct, 0)) / 100.0, 0) AS monto,
       date_trunc('minute', evento_utc AT TIME ZONE 'UTC') AS minuto_utc,
       evento_utc
FROM ordenadas
WHERE posicion = 1;

CREATE OR REPLACE VIEW v_ventas_por_minuto AS
SELECT minuto_utc,
       count(*)                AS lineas,
       sum(cantidad)           AS unidades,
       sum(monto)              AS monto,
       count(DISTINCT id_ticket) AS tickets
FROM v_ventas_depuradas
GROUP BY minuto_utc;

CREATE OR REPLACE VIEW v_ventas_por_producto AS
SELECT v.id_producto, p.nombre_producto, p.categoria,
       sum(v.cantidad) AS unidades, sum(v.monto) AS monto
FROM v_ventas_depuradas v
JOIN productos p ON p.id_producto = v.id_producto
GROUP BY v.id_producto, p.nombre_producto, p.categoria;

-- ---------------------------------------------------------------------------
-- Permisos del usuario de solo lectura para Superset (el rol lo crea db/init)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'superset_ro') THEN
        GRANT USAGE ON SCHEMA public TO superset_ro;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO superset_ro;
        REVOKE ALL ON configuracion FROM superset_ro;
    END IF;
END
$$;
