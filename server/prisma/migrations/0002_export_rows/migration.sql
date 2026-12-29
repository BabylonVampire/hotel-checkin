-- Раньше файл хранился как CSV (все ячейки в кавычках, разделитель ;). Теперь храним строки в JSON, без заголовка.
UPDATE "ExportBatch"
SET "content" = '[["' || replace(replace(substr("content", strpos("content", E'\r\n') + 3), '";"', '","'), E'"\r\n"', '"],["') || ']]'
WHERE "content" LIKE '"%';
