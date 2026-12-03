import { workspaceVersion } from '@/lib/workspace-version';
import { json } from '../response';

export const dynamic = 'force-dynamic';

export function GET(): Response {
  return json({ version: workspaceVersion });
}
