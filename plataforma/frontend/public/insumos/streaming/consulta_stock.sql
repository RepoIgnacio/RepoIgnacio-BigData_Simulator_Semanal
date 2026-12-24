-- Productos que llegaron al punto de reorden o se agotaron, comparando el último stock informado con los
-- parámetros de la actividad batch. Necesita las tablas "procesados" (streaming), "parametros_stock" y "productos" (batch).
-- Sustituye los nombres por los de tus tablas.
WITH ultimo AS (
  SELECT id_tienda, id_producto, stock_resultante AS stock, tipo_movimiento, evento_utc,
         ROW_NUMBER() OVER (
           PARTITION BY id_tienda, id_producto
           ORDER BY evento_utc DESC, ingesta_utc DESC
         ) AS posicion
  FROM procesados
  WHERE tipo_evento = 'movimiento_inventario'
)
SELECT u.id_tienda, u.id_producto, p.nombre_producto, u.stock, ps.punto_reorden,
       CASE WHEN u.stock = 0 THEN 'Quiebre' ELSE 'Crítico' END AS estado
FROM ultimo u
JOIN parametros_stock ps ON ps.id_tienda = u.id_tienda AND ps.id_producto = u.id_producto
JOIN productos p ON p.id_producto = u.id_producto
WHERE u.posicion = 1
  AND u.stock <= ps.punto_reorden
ORDER BY u.stock, u.id_tienda, u.id_producto;
