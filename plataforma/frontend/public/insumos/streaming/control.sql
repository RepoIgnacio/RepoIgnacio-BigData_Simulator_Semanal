-- Control de la entrega: cuántos eventos llegaron y cuántas líneas de venta distintas hay.
-- Sustituye "procesados" por el nombre real de tu tabla.
SELECT tipo_evento,
       COUNT(*)                  AS recibidos,
       COUNT(id_linea)           AS con_id_linea,
       COUNT(DISTINCT id_linea)  AS lineas_distintas,
       MIN(minuto_utc)           AS inicio,
       MAX(minuto_utc)           AS fin
FROM procesados
GROUP BY tipo_evento
ORDER BY tipo_evento;
