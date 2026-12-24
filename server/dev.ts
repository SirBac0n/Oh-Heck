import { networkInterfaces } from 'node:os';
import { startGameServer } from './node-server';

const port = Number(process.env.PORT ?? 8787);
const server = await startGameServer({ port });
const lan = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === 'IPv4' && !a.internal)
  .map((a) => a!.address);
console.log(`Oh Heck game server running on port ${server.port}`);
console.log(`  This computer:   ws://localhost:${server.port}`);
for (const ip of lan) console.log(`  Same Wi-Fi:      ws://${ip}:${server.port}`);
