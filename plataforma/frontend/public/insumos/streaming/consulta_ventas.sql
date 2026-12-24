-- Una fila por línea de venta: conserva la primera ingesta registrada y aparta las que no tienen id_linea.
-- Sustituye "procesados" por el nombre real de tu tabla.
WITH ordenadas AS (
  SELECT id_linea, id_ticket, id_tienda, id_producto, cantidad, precio_unitario, monto, minuto_utc,
         ROW_NUMBER() OVER (
           PARTITION BY id_linea
           ORDER BY ingesta_utc, evento_utc
         ) AS posicion
  FROM procesados
  WHERE tipo_evento = 'venta_pos'
    AND id_linea IS NOT NULL
)
SELECT id_linea, id_ticket, id_tienda, id_producto, cantidad, precio_unitario, monto, minuto_utc
FROM ordenadas
WHERE posicion = 1
ORDER BY minuto_utc, id_linea;
