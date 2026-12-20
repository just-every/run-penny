import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdir,mkdtemp,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {privateDirectory} from '@runeditrun/rer/private-files'
import {commandEnvironment} from '../../scripts/installer/settings.mjs'
import {pathToFileURL} from 'node:url'

test('[BASE-OPS-001] the public deploy dry run takes the setup answers and builds the real artifact without credentials or provider requests',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'penny-deploy-dry-run-')),requests=join(directory,'requests.jsonl')
 const environment='sender-'+randomBytes(8).toString('hex')
 const parent=await privateDirectory(process.cwd(),['.rer','deploy','environments'])
 const savedDirectory=join(parent,environment)
 await mkdir(savedDirectory,{mode:0o700})
 try{
  const fixture=pathToFileURL(resolve('tests/installer/cloudflare-dry-run-fixture.mjs')).href
  const invoke=(flags=[],settings={})=>new Promise((done,reject)=>{
   const child=spawn(process.execPath,['node_modules/@runeditrun/rer/global/rer.mjs','deploy','--dry-run','--owner-name','Owner',...flags],{env:{...commandEnvironment(),
    CLOUDFLARE_ACCOUNT_ID:'',CLOUDFLARE_API_TOKEN:'',...settings,
    PENNY_DRY_RUN_REQUESTS:requests,NODE_OPTIONS:`--import=${fixture}`},stdio:['ignore','pipe','pipe']})
   let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output=(output+data).slice(-16000)})
   child.on('error',reject);child.on('close',(code,signal)=>done({code,signal,output}))
  })
  const before=await stat('dist/server/index.js').catch(()=>null)
  // The owner dry run is a local build/plan. Target credentials,
  // permissions and remote readiness are checked only by a real deployment.
  // The company's setup answers reach the deploy hook (rer deploy --answers).
  const answers=join(directory,'answers.json')
  await writeFile(answers,JSON.stringify({OPERATOR_EMAIL:'owner@example.com',APP_ORIGIN:'https://feedback.example.com',WORKSPACE_TIMEZONE:'Australia/Brisbane'}),{mode:0o600})
  const result=await invoke(['--answers',answers,'--environment',environment,'--json'],{MAIL_PROVIDER:'later'})
  assert.equal(result.code,0,result.output);assert.equal(result.signal,null)
  // A generic plan can also exit successfully after a custom hook refuses.
  // Require Penny's actual environment-specific resource and schedule plan.
  const preview=JSON.parse(result.output.split('\n').find(line=>line.startsWith('{')&&line.includes('"event":"result"')))
  assert.equal(preview.deployed,false)
  assert.equal(preview.providerChecked,false)
  assert.equal(preview.worker,'penny-'+environment)
  for(const kind of ['d1','r2','queues'])assert.deepEqual(preview.resources[kind],preview.plan[kind].map(item=>item.name))
  assert.deepEqual(preview.schedules,preview.plan.crons.map(cron=>({cron})))
  const built=await stat('dist/server/index.js')
  assert.ok(!before||built.mtimeMs>before.mtimeMs,'The public command builds the real Worker artifact')
  assert.equal(await readFile(requests,'utf8').catch(()=>''),'','Dry run makes no provider request, including reads')
  // A real invalid target still has a failing CLI exit before any build/effect.
  const invalid=await invoke(['--environment','../invalid'])
  assert.notEqual(invalid.code,0,invalid.output)
  assert.equal((await stat('dist/server/index.js')).mtimeMs,built.mtimeMs,'Invalid deployment target refuses before building')
  assert.equal(await readFile(requests,'utf8').catch(()=>''),'','Invalid target makes no provider request')
  const domainFile=join(directory,'domain.env')
  // home.arpa stays local and exercises rer's configured-sender preflight.
  const mailbox=role=>`${role}@${environment}.home.arpa`
  const sender=mailbox('feedback')
  const binding=[{name:'EMAIL',allowed_sender_addresses:[sender,mailbox('support')],allowed_destination_addresses:['owner@example.com','requester@example.test']}]
  const settings={MAIL_PROVIDER:'cloudflare',MAIL_FROM:sender,MAIL_SEND_EMAIL:JSON.stringify(binding)}
  await writeFile(domainFile,Object.entries(settings).map(([name,value])=>`${name}=${value}\n`).join(''),{mode:0o600})
  const domainAnswers=join(directory,'domain-answers.json')
  await writeFile(domainAnswers,JSON.stringify({...JSON.parse(await readFile(answers,'utf8')), company:{name:'Harbor Works',address:'21 Wharf Road, Brisbane QLD 4000'}}),{mode:0o600})
  const flags=['--answers',domainAnswers,'--environment',environment]
  const domain=await invoke([...flags,'--env-file',domainFile])
  assert.equal(domain.code,0,domain.output)
  assert.match(domain.output,/Email Sending binding: EMAIL/)
  assert.doesNotMatch(domain.output,/production sign-in mail:|MAIL_ACCOUNT_ID|send_email binding from mail\.domain/)
  const saved=join(savedDirectory,'secrets.json')
  assert.equal(await stat(saved).catch(()=>null),null,'Dry run creates no credentials')
  await writeFile(domainFile,`MAIL_PROVIDER=cloudflare\nMAIL_FROM=${mailbox('other')}\nMAIL_SEND_EMAIL=${settings.MAIL_SEND_EMAIL}\n`)
  const beforeRefusal=await stat('dist/server/index.js')
  const conflict=await invoke([...flags,'--env-file',domainFile])
  assert.notEqual(conflict.code,0)
  assert.match(conflict.output,/sender allowed by the EMAIL binding/)
  assert.equal((await stat('dist/server/index.js')).mtimeMs,beforeRefusal.mtimeMs)

  const excluded=[{...binding[0],allowed_destination_addresses:['requester@example.test']}]
  await writeFile(domainFile,`MAIL_PROVIDER=cloudflare\nMAIL_FROM=${sender}\nMAIL_SEND_EMAIL=${JSON.stringify(excluded)}\n`)
  const excludedOwner=await invoke([...flags,'--env-file',domainFile,'--json'])
  assert.notEqual(excludedOwner.code,0)
  assert.match(excludedOwner.output,/owner sign-in.*recipient/i)
  assert.doesNotMatch(excludedOwner.output,/requester@example\.test/)
  assert.equal((await stat('dist/server/index.js')).mtimeMs,beforeRefusal.mtimeMs,'An excluded owner refuses before building')
  assert.equal(await stat(saved).catch(()=>null),null)

  await writeFile(saved,JSON.stringify(settings),{mode:0o600})
  const retry=await invoke([...flags,'--json'])
  assert.equal(retry.code,0,retry.output)
  const resultLine=retry.output.split('\n').find(line=>line.startsWith('{')&&line.includes('"event":"result"'))
  const receipt=JSON.parse(resultLine)
  assert.deepEqual(receipt.plan.send_email,['EMAIL'])
  assert.doesNotMatch(JSON.stringify(receipt.neededForRealDeploy),/production sign-in mail:|MAIL_ACCOUNT_ID/)
  assert.doesNotMatch(retry.output,/requester@example\.test/,'The plan keeps recipient addresses private')
  const retryBuild=await stat('dist/server/index.js')
  const unrestricted=JSON.stringify([{name:'EMAIL',allowed_sender_addresses:binding[0].allowed_sender_addresses}])
  const widened=await invoke([...flags,'--json'],{MAIL_SEND_EMAIL:unrestricted})
  assert.notEqual(widened.code,0)
  assert.match(widened.output,/conflicts with the saved grant/i)
  assert.doesNotMatch(widened.output,/requester@example\.test/)
  assert.equal((await stat('dist/server/index.js')).mtimeMs,retryBuild.mtimeMs,'A conflicting retry refuses before building')
  assert.deepEqual(JSON.parse(await readFile(saved,'utf8')),settings)
  await rm(saved)
  await symlink(domainFile,saved)
  const unsafe=await invoke(flags)
  assert.notEqual(unsafe.code,0)
  assert.equal((await stat('dist/server/index.js')).mtimeMs,retryBuild.mtimeMs,'Unsafe retry custody refuses before building')
  assert.equal(await readFile(requests,'utf8').catch(()=>''),'','First deploy and retry dry runs make no provider requests')
 }finally{
  await rm(savedDirectory,{recursive:true,force:true})
  await rm(directory,{recursive:true,force:true})
 }
})
