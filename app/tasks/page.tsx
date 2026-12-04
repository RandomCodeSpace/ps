import { workspaceVersion } from '@/lib/workspace-version';
import {
  chatGPTSignInPath,
  chatGPTSignOutPath,
  getChatGPTUser,
} from '../chatgpt-auth';
import { TaskWorkspace } from '../task-workspace';

export const dynamic = 'force-dynamic';

export default async function TasksPage() {
  const user = await getChatGPTUser();

  return (
    <TaskWorkspace
      version={workspaceVersion}
      displayName={user?.displayName ?? null}
      signInPath={chatGPTSignInPath('/tasks')}
      signOutPath={chatGPTSignOutPath('/tasks')}
    />
  );
}
