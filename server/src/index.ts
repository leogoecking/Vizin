// Entrada do Worker (wrangler.jsonc → main). O handler fica em worker.ts (testável sem o runtime).
export { RoomDO } from './room/RoomDO';
import { handler } from './worker';
export default handler;
