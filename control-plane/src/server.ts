import {Pool} from 'pg';import {startControlApi} from './http.js';
// U5-B loopback-only host. No cloud deployment or reviewer bootstrap is exposed.
async function main(){
 if(process.env.FOX_CP_PROFILE!=='ISOLATED_QA')throw Error('FOX_CP_PROFILE');
 const databaseUrl=process.env.FOX_CP_DATABASE_URL,issuer=process.env.FOX_CP_ISSUER,audience=process.env.FOX_CP_AUDIENCE,clientId=process.env.FOX_CP_CLIENT_ID;
 if(!databaseUrl||!issuer||!audience||!clientId)throw Error('FOX_CP_CONFIGURATION');const db=new URL(databaseUrl);if(db.hostname!=='127.0.0.1'||!/^fox_u5b_qa_/.test(db.pathname.slice(1)))throw Error('FOX_CP_DISPOSABLE_DATABASE_ONLY');
 const port=Number(process.env.FOX_CP_PORT??0);if(!Number.isInteger(port)||port<0||port>65535)throw Error('FOX_CP_PORT');
 const pool=new Pool({connectionString:databaseUrl,max:5,connectionTimeoutMillis:3000,idleTimeoutMillis:1000,application_name:'fox-cp-api'});
 const api=await startControlApi(pool,{issuer,audience,clientIds:[clientId],isolatedQa:true},{port});console.log(JSON.stringify({ready:true,url:api.url,profile:'ISOLATED_QA'}));
 for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>{void api.close().then(()=>pool.end()).then(()=>process.exit(0));});
}
void main().catch(()=>{console.error('FOX_CP_STARTUP_REFUSED');process.exitCode=1;});
