-- «Boshqasiga qo'shish» on the edited invoice (docs/FURA-INVOYSI.md): a light
-- good travels inside another row's places. The row keeps its own figures and
-- remembers its host; NULL = it stands by itself. No foreign key: the lines
-- are written anew at every save, and a host that is gone reads as «none».
ALTER TABLE "batch_invoice_lines" ADD COLUMN "into_id" uuid;
