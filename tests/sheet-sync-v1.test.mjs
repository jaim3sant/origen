import assert from "node:assert/strict";
import test from "node:test";
import { canRecoverMaterializedCreate, createSheetOperationV1, isRetryableSheetReceipt, materializedCreateRecovery, parsePendingSheetOperations, syncGuideToSheetWithReceipt, verifiedValuesMatch } from "../lib/google-sheets-sync.ts";

function configure() {
  globalThis.__ORIGEN_SHEETS_WEBHOOK_URL__ = "https://example.test/sync";
  globalThis.__ORIGEN_SHEETS_SECURITY_KEY__ = "test-only";
}

test("create and update use the single v1 envelope and exclude address", () => {
  const create = createSheetOperationV1({ operationId:"op-create", operationType:"create", codigoGuia:"ORI-TEST-000001", changes:{empresa:"Prueba",puntoEntrega:"Destino",estado:"Solicitada",cajasSolicitadas:2} });
  const update = createSheetOperationV1({ operationId:"op-update", operationType:"update", codigoGuia:"ORI-TEST-000001", changes:{estado:"Confirmada",fechaProgramada:"2026-09-18T14:00"} });
  assert.equal(create.contractVersion,1);
  assert.equal(update.operationType,"update");
  assert.equal("direccionEntrega" in create.changes,false);
  assert.equal("fechaConfirmacion" in update.changes,false);
});

test("verifiedValues must contain and match every submitted field", () => {
  const operation=createSheetOperationV1({operationId:"op-verify",operationType:"update",codigoGuia:"ORI-TEST-000002",changes:{estado:"Confirmada",cajasSolicitadas:3}});
  assert.equal(verifiedValuesMatch(operation,{estado:"Confirmada",cajasSolicitadas:3}),true);
  assert.equal(verifiedValuesMatch(operation,{estado:"Confirmada"}),false);
  assert.equal(verifiedValuesMatch(operation,{estado:"Confirmada",cajasSolicitadas:4}),false);
});

test("verifiedValues compare dates by instant and numeric fields numerically", () => {
  const operation=createSheetOperationV1({operationId:"op-semantic",operationType:"create",codigoGuia:"ORI-TEST-SEMANTIC",changes:{fechaCreacion:"2026-09-17T22:07:13.369Z",fechaProgramada:"2026-09-17T17:00",cajasSolicitadas:1,estado:"Solicitada"}});
  assert.equal(verifiedValuesMatch(operation,{fechaCreacion:"2026-09-17T22:07:13.369Z",fechaProgramada:"2026-09-17T22:00:00.000Z",cajasSolicitadas:"1",estado:"Solicitada"}),true);
  assert.equal(verifiedValuesMatch(operation,{fechaCreacion:"2026-09-17T22:07:13.369Z",fechaProgramada:"2026-09-17T22:01:00.000Z",cajasSolicitadas:"1",estado:"Solicitada"}),false);
  assert.equal(verifiedValuesMatch(operation,{fechaCreacion:"2026-09-17T22:07:13.369Z",fechaProgramada:"2026-09-17T22:00:00.000Z",cajasSolicitadas:"1"}),false);
});

test("a create materialized before a rejected response recovers as a fresh update", () => {
  const create = createSheetOperationV1({ operationId:"create-stuck", operationType:"create", codigoGuia:"ORI-2026-000122", changes:{ fechaCreacion:"2026-09-21T22:32:09.948Z", empresa:"Wipala", estado:"Solicitada", cajasSolicitadas:1 } });
  const receipt = { success:false, operationId:"create-stuck", status:"rejected", verifiedValues:{}, httpStatus:200, response:{ error:"La guía ya existe en Guias pero sus valores no coinciden con esta operación create." }, error:"La guía ya existe en Guias pero sus valores no coinciden con esta operación create.", errorClass:"rejected" };
  assert.equal(canRecoverMaterializedCreate(create, receipt), true);
  const recovery = materializedCreateRecovery(create);
  assert.equal(recovery.operationType, "update");
  assert.notEqual(recovery.operationId, create.operationId);
  assert.equal("fechaCreacion" in recovery.changes, false);
  assert.equal(recovery.changes.estado, "Solicitada");
});

test("applied and already_applied complete only with matching verifiedValues", async () => {
  configure();
  const operation=createSheetOperationV1({operationId:"op-idempotent",operationType:"update",codigoGuia:"ORI-TEST-000003",changes:{estado:"Confirmada"}});
  let call=0;
  globalThis.fetch=async (_url,init)=>{
    call++;
    const sent=JSON.parse(init.body);
    assert.equal(sent.securityKey,"test-only");
    assert.equal(sent.operation.contractVersion,1);
    assert.equal(sent.operation.operationId,"op-idempotent");
    return Response.json({operationId:sent.operation.operationId,status:call===1?"applied":"already_applied",verifiedValues:sent.operation.changes});
  };
  assert.deepEqual((await syncGuideToSheetWithReceipt(operation)).status,"applied");
  const repeated=await syncGuideToSheetWithReceipt(operation);
  assert.equal(repeated.success,true);
  assert.equal(repeated.status,"already_applied");
});

test("lost response leaves operation retryable with the same permanent operationId", async () => {
  configure();
  const operation=createSheetOperationV1({operationId:"op-lost-response",operationType:"update",codigoGuia:"ORI-TEST-000004",changes:{fechaEntregaReal:"2026-09-17T20:00:00.000Z"}});
  globalThis.fetch=async()=>{throw new DOMException("timeout","TimeoutError")};
  const lost=await syncGuideToSheetWithReceipt(operation);
  assert.equal(lost.success,false);
  assert.equal(lost.error,"timeout_sin_confirmacion");
  assert.equal(operation.operationId,"op-lost-response");
  globalThis.fetch=async()=>Response.json({operationId:"op-lost-response",status:"already_applied",verifiedValues:operation.changes});
  const replay=await syncGuideToSheetWithReceipt(operation);
  assert.equal(replay.success,true);
  assert.equal(replay.status,"already_applied");
});

test("same operationId with different payload and invalid fields remain rejected", async () => {
  configure();
  const operation=createSheetOperationV1({operationId:"op-conflict",operationType:"update",codigoGuia:"ORI-TEST-000005",changes:{estado:"Confirmada"}});
  globalThis.fetch=async()=>Response.json({operationId:"op-conflict",status:"rejected",error:"operation_id_payload_mismatch",verifiedValues:{}});
  const conflict=await syncGuideToSheetWithReceipt(operation);
  assert.equal(conflict.success,false);
  assert.equal(conflict.status,"rejected");
  globalThis.fetch=async()=>Response.json({operationId:"op-conflict",status:"rejected",error:"invalid_field",verifiedValues:{}});
  const invalid=await syncGuideToSheetWithReceipt(operation);
  assert.equal(invalid.success,false);
  assert.equal(invalid.error,"invalid_field");
});

test("Apps Script health payload after POST remains safely retryable", async () => {
  configure();
  const operation=createSheetOperationV1({operationId:"op-health-redirect",operationType:"update",codigoGuia:"ORI-TEST-000008",changes:{estado:"En ruta"}});
  globalThis.fetch=async()=>Response.json({success:true,service:"Origen Logistics Sync",version:"10",status:"active"});
  const receipt=await syncGuideToSheetWithReceipt(operation);
  assert.equal(receipt.success,false);
  assert.equal(receipt.error,"operation_id_no_coincide");
  assert.equal(isRetryableSheetReceipt(receipt),true);
});

test("Apps Script redirects preserve POST until the final ContentService response", async () => {
  const operation=createSheetOperationV1({operationId:"op-redirect-post",operationType:"update",codigoGuia:"ORI-TEST-REDIRECT",changes:{estado:"Confirmada"}});
  const calls=[];
  globalThis.fetch=async(url, options)=>{
    calls.push({url:String(url),method:options.method});
    if(calls.length===1) return new Response(null,{status:302,headers:{location:"https://script.google.com/macros/s/new-deployment/exec"}});
    if(calls.length===2) return new Response(null,{status:302,headers:{location:"https://script.googleusercontent.com/macros/echo?token=result"}});
    return Response.json({operationId:operation.operationId,status:"applied",verifiedValues:operation.changes});
  };
  const receipt=await syncGuideToSheetWithReceipt(operation);
  assert.equal(receipt.success,true);
  assert.deepEqual(calls.map((call)=>call.method),["POST","POST","GET"]);
});

test("real write errors and verified-value mismatches never complete the operation", async () => {
  configure();
  const operation=createSheetOperationV1({operationId:"op-write-error",operationType:"update",codigoGuia:"ORI-TEST-000007",changes:{cajasSolicitadas:8,notas:"Prueba controlada"}});
  globalThis.fetch=async()=>Response.json({operationId:"op-write-error",status:"failed",error:"sheet_write_failed",verifiedValues:{}},{status:500});
  const writeError=await syncGuideToSheetWithReceipt(operation);
  assert.equal(writeError.success,false);
  assert.equal(writeError.httpStatus,500);
  globalThis.fetch=async()=>Response.json({operationId:"op-write-error",status:"applied",verifiedValues:{cajasSolicitadas:7,notas:"Prueba controlada"}});
  const mismatch=await syncGuideToSheetWithReceipt(operation);
  assert.equal(mismatch.success,false);
  assert.equal(mismatch.error,"verified_values_no_coinciden");
});

test("legacy operations retain the legacy envelope and receipt validation", async () => {
  configure();
  const legacy={codigoGuia:"ORI-LEGACY-000001",estado:"Confirmada",fechaProgramada:"2026-09-18T14:00"};
  globalThis.fetch=async(_url,init)=>{
    const body=JSON.parse(init.body);
    assert.deepEqual(body.guide,legacy);
    assert.equal(body.contractVersion,undefined);
    return Response.json({success:true,verified:true,updatedFields:["estado","fechaProgramada"]});
  };
  const receipt=await syncGuideToSheetWithReceipt(legacy);
  assert.equal(receipt.success,true);
  assert.equal(receipt.status,"applied");
});

test("verified legacy rows may acknowledge immutable metadata as ignored", async () => {
  configure();
  const legacy={codigoGuia:"ORI-LEGACY-000002",fechaCreacion:"2026-09-17T19:53:22.851Z",empresa:"Wipala",puntoEntrega:"Mi Comisariato",direccionEntrega:"Via Daule",estado:"Solicitada",cajasSolicitadas:20,fechaProgramada:"2026-09-18T08:00",notas:"",enlaceSeguimiento:"https://example.test/seguimiento"};
  globalThis.fetch=async()=>Response.json({success:true,verified:true,updatedFields:["empresa","puntoEntrega","estado","cajasSolicitadas","fechaProgramada","notas","enlaceSeguimiento"],ignoredFields:["fechaCreacion","direccionEntrega"]});
  const receipt=await syncGuideToSheetWithReceipt(legacy);
  assert.equal(receipt.success,true);
  assert.equal(receipt.status,"applied");
});

test("legacy ignoredFields cannot acknowledge mutable business fields", async () => {
  configure();
  const legacy={codigoGuia:"ORI-LEGACY-000003",empresa:"Wipala",estado:"Solicitada"};
  globalThis.fetch=async()=>Response.json({success:true,verified:true,updatedFields:["estado"],ignoredFields:["empresa"]});
  const receipt=await syncGuideToSheetWithReceipt(legacy);
  assert.equal(receipt.success,false);
  assert.equal(receipt.error,"respuesta_legacy_rechazada");
});

test("FIFO parsing preserves two consecutive operations and legacy payloads exactly", () => {
  const first=createSheetOperationV1({operationId:"fifo-1",operationType:"create",codigoGuia:"ORI-TEST-000006",changes:{estado:"Solicitada"}});
  const second=createSheetOperationV1({operationId:"fifo-2",operationType:"update",codigoGuia:"ORI-TEST-000006",changes:{estado:"Confirmada"}});
  const legacy={codigoGuia:"ORI-2026-000098",fechaConfirmacion:"2026-09-15T18:48:00.000Z"};
  const parsed=parsePendingSheetOperations(JSON.stringify([first,second,legacy]));
  assert.deepEqual(parsed,[first,second,legacy]);
});
