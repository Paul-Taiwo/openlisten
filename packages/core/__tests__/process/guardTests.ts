import './denyRepositoryEnv.ts';
import { withGuard } from './ownedProcess.ts';

process.env.NODE_OPTIONS = withGuard(process.env.NODE_OPTIONS);
