import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from '../../src/db.js';
import { reserveDevices } from '../../src/service.js';

const db=openDatabase(workerData.dbPath);
const barrier=new Int32Array(workerData.barrier);
parentPort.postMessage({ready:true});
Atomics.wait(barrier,0,0);
try { parentPort.postMessage({ok:true,result:reserveDevices(db,workerData.input,{id:'admin'})}); }
catch(error) { parentPort.postMessage({ok:false,code:error.code,message:error.message}); }
finally { db.close(); }
