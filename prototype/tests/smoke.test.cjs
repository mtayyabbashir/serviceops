/** Offline role and route smoke tests. Run: node tests/smoke.test.cjs */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const elements={app:{innerHTML:''},'modal-root':{innerHTML:''},'toast-root':{appendChild(){}}};
const handlers={},store={};
const document={getElementById(id){return elements[id]||(elements[id]={innerHTML:''})},querySelector(){return null},addEventListener(k,fn){handlers[k]=fn},createElement(){return {className:'',innerHTML:'',style:{},appendChild(){},remove(){}}}};
const ctx={window:{scrollTo(){}},document,localStorage:{getItem(k){return store[k]||null},setItem(k,v){store[k]=v}},Date,Math,Intl,Number,String,JSON,Array,Set,Map,Blob,URL,console,setTimeout(){},confirm(){return true}};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root,'assets/catalog.js'),'utf8'),ctx);
vm.runInContext(fs.readFileSync(path.join(root,'assets/app.js'),'utf8'),ctx);
assert.equal(ctx.window.SERVICEOPS_CATALOG.features.length,227);
assert.equal(ctx.window.SERVICEOPS_CATALOG.processes.length,97);
assert.equal(ctx.window.SERVICEOPS_CATALOG.rules.length,55);
assert.equal(ctx.window.SERVICEOPS_VERTICALS.length,12);
const app=ctx.window.ServiceOpsDemo;
assert.equal(app.getState().counts.tenants,3);
assert.equal(app.getState().counts.appointments,216);
const roles={
 platform_admin:['platform','tenants','plans','support','platform_analytics','audit','blueprint'],
 business_admin:['overview','calendar','appointments','frontdesk','customers','leads','services','staff','roster','resources','branches','tasks','payments','packages','inventory','marketing','workflows','analytics','settings','verticals','permissions','integrations','subscription','audit','blueprint'],
 branch_manager:['overview','calendar','appointments','frontdesk','customers','leads','services','staff','roster','resources','tasks','payments','packages','inventory','marketing','analytics'],
 receptionist:['overview','calendar','appointments','frontdesk','customers','leads','packages','payments','tasks'],
 service_provider:['overview','calendar','appointments','roster','customers','tasks','profile'],
 cashier:['overview','frontdesk','payments','packages','customers','inventory','tasks'],
 customer:['customer_home','customer_book','customer_appointments','customer_packages','profile']};
let total=0;
for(const [role,pages] of Object.entries(roles)){
 app.switchRole(role,'t1');
 for(const page of pages){app.navigate(page);assert(elements.app.innerHTML.includes('id="page-content"'));assert(elements.app.innerHTML.includes('sidebar'));assert(elements.app.innerHTML.length>1500);total++}
}
app.switchRole('service_provider','t1');assert(!elements.app.innerHTML.includes('data-nav="tenants"'));
app.switchRole('cashier','t1');assert(!elements.app.innerHTML.includes('data-nav="staff"'));
app.switchRole('platform_admin','t1');assert(elements.app.innerHTML.includes('Platform overview'));
assert(Object.keys(handlers).includes('submit'));
console.log(`PASS: ${total} role/page combinations, 227 features, 97 processes, 55 rules, 12 industry packs, seven demo personas`);
