-- AlterTable
ALTER TABLE "task_types" ADD COLUMN     "parent_id" UUID,
ADD COLUMN     "sort_order" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "task_type_departments" (
    "task_type_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,

    CONSTRAINT "task_type_departments_pkey" PRIMARY KEY ("task_type_id","department_id")
);

-- CreateIndex
CREATE INDEX "task_types_parent_id_idx" ON "task_types"("parent_id");

-- AddForeignKey
ALTER TABLE "task_types" ADD CONSTRAINT "task_types_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "task_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_type_departments" ADD CONSTRAINT "task_type_departments_task_type_id_fkey" FOREIGN KEY ("task_type_id") REFERENCES "task_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_type_departments" ADD CONSTRAINT "task_type_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
