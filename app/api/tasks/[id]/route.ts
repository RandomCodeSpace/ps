import { getDb } from '@/db';
import { tasks } from '@/db/schema';
import { json, noContent } from '../../response';
import {
  ownedTask,
  readTaskInput,
  taskFields,
  taskNotFound,
  withTaskUser,
} from '../task-route';

type TaskRouteContext = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export function PATCH(
  request: Request,
  { params }: TaskRouteContext,
): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const { id } = await params;
    const fields = await readTaskInput(request);
    const [task] = await getDb()
      .update(tasks)
      .set({ ...fields, updatedAt: new Date().toISOString() })
      .where(ownedTask(id, ownerId))
      .returning(taskFields);

    return task ? json({ task }) : taskNotFound();
  });
}

export function DELETE(
  request: Request,
  { params }: TaskRouteContext,
): Promise<Response> {
  return withTaskUser(request, async (ownerId) => {
    const { id } = await params;
    const [task] = await getDb()
      .delete(tasks)
      .where(ownedTask(id, ownerId))
      .returning({ id: tasks.id });

    return task ? noContent() : taskNotFound();
  });
}
