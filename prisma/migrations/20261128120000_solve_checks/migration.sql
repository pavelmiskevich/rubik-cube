-- Инварианты сборки на уровне базы (#122, TECHDEBT п. 4). Prisma не описывает
-- CHECK в схеме, поэтому ограничения живут только здесь.
--
-- timeMs >= 0, а не > 0: saveSolve отсекает время <= 0 до округления, и
-- доли миллисекунды округлились бы в 0 — такая строка не должна ронять
-- миграцию на выкладке.
ALTER TABLE "Solve" ADD CONSTRAINT "Solve_timeMs_nonnegative" CHECK ("timeMs" >= 0);

-- +2 и DNF взаимоисключают друг друга по правилам WCA.
ALTER TABLE "Solve" ADD CONSTRAINT "Solve_penalty_exclusive" CHECK (NOT ("isDNF" AND "isPlusTwo"));
