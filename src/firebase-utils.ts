/** Non-destructive Firebase adapter for the Danawa crawler. No collection deletion. */
import * as admin from 'firebase-admin'
import type { ComponentData } from './types'
import { prepareFromComputerzone } from './normalization-bridge'
import { safeUpsertProduct, type SaveResult } from './safe-upsert-core'
import fs from 'fs'
import path from 'path'

let firebaseInitialized=false
let writeMode:'dry-run'|'apply'='dry-run'

export function initFirebase():boolean {
  try {
    if(firebaseInitialized)return true
    const projectId=process.env.FIREBASE_PROJECT_ID
    if(!projectId)throw new Error('FIREBASE_PROJECT_ID 환경변수가 필요합니다.')
    const chosen=process.env.CRAWLER_WRITE_MODE || 'dry-run'
    if(chosen!=='dry-run' && chosen!=='apply')throw new Error('CRAWLER_WRITE_MODE는 dry-run 또는 apply여야 합니다.')
    writeMode=chosen
    if(writeMode==='apply' && process.env.CRAWLER_APPLY_PROJECT!==projectId)
      throw new Error('실제 반영에는 CRAWLER_APPLY_PROJECT=FIREBASE_PROJECT_ID를 명시해야 합니다.')
    // Validate parser availability before connecting or crawling any page.
    prepareFromComputerzone()
    const localKey=path.join(process.cwd(),'serviceAccountKey.json')
    let credential:ReturnType<typeof admin.credential.cert>
    if(fs.existsSync(localKey)){
      const data=JSON.parse(fs.readFileSync(localKey,'utf8')) as {project_id?:string;client_email?:string;private_key?:string}
      if(data.project_id!==projectId)throw new Error('서비스 계정 프로젝트와 FIREBASE_PROJECT_ID가 다릅니다.')
      credential=admin.credential.cert({projectId,clientEmail:data.client_email||'',privateKey:data.private_key||''})
    }else{
      const clientEmail=process.env.FIREBASE_CLIENT_EMAIL
      const privateKey=process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g,'\n')
      if(!clientEmail||!privateKey)throw new Error('Firebase 인증 환경변수/서비스 계정 파일이 없습니다.')
      credential=admin.credential.cert({projectId,clientEmail,privateKey})
    }
    if(admin.apps.length){
      if(admin.app().options.projectId!==projectId)throw new Error('이미 초기화된 Firebase 프로젝트 ID가 다릅니다.')
    }else admin.initializeApp({credential,projectId})
    firebaseInitialized=true
    console.log(`Firebase 프로젝트 ${projectId} 연결 준비 완료. 모드=${writeMode}`)
    return true
  }catch(error){
    console.error('Firebase 초기화 거부:',error instanceof Error?error.message:String(error))
    return false
  }
}

export async function saveComponentData(component:ComponentData):Promise<SaveResult>{
  if(!firebaseInitialized)throw new Error('Firebase 인증이 초기화되지 않았습니다.')
  return safeUpsertProduct({
    db:admin.firestore(),component,
    prepare:prepareFromComputerzone(),
    mode:writeMode,
  })
}
