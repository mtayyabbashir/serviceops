/** ServiceOps v1.1 — workflow regression suite, no browser or backend required. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const elements={app:{innerHTML:''},'modal-root':{innerHTML:''},'toast-root':{appendChild(){}}};const events={},store={};
const document={getElementById(id){return elements[id]||null},querySelector(){return null},addEventListener(k,fn){events[k]=fn},createElement(){return {innerHTML:'',className:'',remove(){},style:{}}}};
class FakeFormData {constructor(form){this.form=form}entries(){return Object.entries(this.form.data||{})}}
const ctx={document,FormData:FakeFormData,window:{scrollTo(){}},localStorage:{getItem(k){return store[k]||null},setItem(k,v){store[k]=v}},Date,Math,Intl,Number,String,JSON,Array,Set,Map,Blob,URL,console,setTimeout(){},confirm(){return true}};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root,'assets/catalog.js'),'utf8'),ctx);
const src=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
const augmented=src.replace(/render\(\);\s*\}\)\(\);\s*$/,`window.TEST={db,ui,customerResults,validateBooking,openBooking,openRosterShift,saveRosterShift,submitPayment,invoiceTotals,queueConfirmation,staffShiftInfo,isMedical,marketingPage,settingsPage,frontdeskPage,submitInlineCustomer,submitBooking};render();})();`);
assert.notEqual(augmented,src,'Test hooks injected');vm.runInContext(augmented,ctx);
const app=ctx.window.ServiceOpsDemo,t=ctx.window.TEST,{db}=t;
let checks=0;function ok(v,msg){assert(v,msg);checks++}function eq(a,b,msg){assert.equal(a,b,msg);checks++}
const q=db.customers[0].phone;const family=t.customerResults(q);eq(family.length,3,'shared phone has 3 distinct profiles');ok(new Set(family.map(x=>x.id)).size===3,'each profile has unique ID');
t.openBooking();ok(elements['modal-root'].innerHTML.includes('booking-customer-query'),'search field exists');ok(elements['modal-root'].innerHTML.includes('inline-customer-form'),'inline creation exists');ok(elements['modal-root'].innerHTML.includes('form="booking-form"'),'picker field associated with booking form');
const future=(offset)=>{const x=new Date();x.setDate(x.getDate()+offset);while(x.getDay()===0)x.setDate(x.getDate()+1);return [x.getFullYear(),String(x.getMonth()+1).padStart(2,'0'),String(x.getDate()).padStart(2,'0')].join('-')};
const date=future(20),base={branchId:'b1',serviceId:'v1',staffId:'s1',resourceId:'r1',date,time:'10:00'};
let free=t.validateBooking(base);ok(!free.error,'available doctor+chair on a future day');
const blocking={id:'test_appt_conflict',tenantId:'t1',branchId:'b1',customerId:'c1',serviceId:'v1',staffId:'s1',resourceId:'r1',date,time:'10:00',status:'confirmed',amount:2500};db.appointments.push(blocking);
let overlap=t.validateBooking(base);ok(overlap.error?.includes('overlapping'),'same doctor cannot be double booked');
let chair=t.validateBooking({...base,staffId:'s2'});ok(chair.error?.includes('resource'),'chair cannot be booked by another doctor at same time');
let otherChair=t.validateBooking({...base,staffId:'s2',resourceId:'r2'});ok(!otherChair.error,'different provider and chair can be booked concurrently');
const d2=future(25),med=db.tenants.find(x=>x.id==='t1');med.settings.allowExtendedShifts=true;med.settings.maxExtraPatients=5;
db.rosterShifts.push({id:'rost-test',tenantId:'t1',staffId:'s1',date:d2,start:'09:00',end:'18:00',breakStart:'13:00',breakEnd:'13:30',regularCapacity:1,extraCapacity:1,extended:true,extendedEnd:'20:00',status:'published'});
const more={...base,date:d2,time:'10:00'};
ok(!t.validateBooking(more).error,'first standard-capacity booking allowed');
db.appointments.push({...blocking,id:'test_capacity_1',date:d2,time:'10:00'});
const extra=t.validateBooking({...more,time:'11:00'});ok(!extra.error&&extra.capacity.extended,'second patient allowed by extended capacity');
db.appointments.push({...blocking,id:'test_capacity_2',date:d2,time:'11:00'});
ok(t.validateBooking({...more,time:'12:00'}).error?.includes('capacity'),'additional patient limit enforced');
// A break still blocks a patient even during an extended shift.
ok(t.validateBooking({...more,time:'13:00'}).error?.includes('break'),'daily roster break blocks booking');
const sport={id:'test-sport',name:'Sports Venue',industry:'Sports Facility',settings:{open:'09:00',close:'22:00'}};
db.tenants.push(sport);db.branches.push({id:'sportsbranch',tenantId:sport.id,name:'Court',open:'09:00',close:'22:00',status:'active'});db.services.push({id:'courtsvc',tenantId:sport.id,name:'Court rental',duration:60,buffer:0,price:3000,resourceType:'Court',status:'active'});db.resources.push({id:'court1',tenantId:sport.id,branchId:'sportsbranch',name:'Court 1',type:'Court',capacity:1,status:'active'});
t.ui.tenantId=sport.id;ok(!t.isMedical(),'sports facility has no medical settings');const slot={branchId:'sportsbranch',serviceId:'courtsvc',resourceId:'court1',staffId:'',date,time:'12:00'};ok(!t.validateBooking(slot).error,'sports court may be booked without a doctor');db.appointments.push({...blocking,id:'court-block',tenantId:sport.id,branchId:'sportsbranch',serviceId:'courtsvc',staffId:'',resourceId:'court1',date,time:'12:00'});ok(t.validateBooking(slot).error?.includes('resource'),'same court cannot be double-booked');ok(!t.settingsPage().includes('Enable medical extended shifts'),'sports industry hides medical capacity');
t.ui.tenantId='t1';ok(t.settingsPage().includes('Enable medical extended shifts'),'healthcare admin sees medical controls');
// Full/partial invoice accounting before visit completion.
const invoiceAppt={...blocking,id:'test_invoice',date:d2,time:'17:00',status:'confirmed',amount:2500};db.appointments.push(invoiceAppt);
const fake=(data)=>({data,querySelectorAll:()=>[],dataset:{}});
t.submitPayment(fake({appointmentId:'test_invoice',customerId:'c1',amount:'1000',method:'Cash',reference:'TEST-REC-1'}));
eq(t.invoiceTotals(invoiceAppt).balance,1500,'partial payment reduces balance');eq(t.invoiceTotals(invoiceAppt).status,'partial','invoice marked partially paid');
t.submitPayment(fake({appointmentId:'test_invoice',customerId:'c1',amount:'1500',method:'Cash',reference:'TEST-REC-2'}));
eq(t.invoiceTotals(invoiceAppt).balance,0,'second payment settles invoice');eq(t.invoiceTotals(invoiceAppt).status,'paid','invoice marked paid');
const previousCount=db.transactions.length;
t.submitPayment(fake({appointmentId:'test_invoice',customerId:'c1',amount:'100',method:'Cash',reference:'TEST-REC-3'}));eq(db.transactions.length,previousCount,'overpayment is rejected');
// Transactional notification is simulated and uses configured placeholders.
med.settings.whatsappConfirmations=true;med.settings.whatsappTemplate='Hi {customer}, {service} is booked at {time} ({booking_reference}).';
const before=db.messageLogs.length;t.queueConfirmation(invoiceAppt);eq(db.messageLogs.length,before+1,'booking confirmation added to local log');ok(db.messageLogs[0].text.includes('Ali Raza')&&db.messageLogs[0].text.includes('TEST_INVOICE'),'template variables substituted');eq(db.messageLogs[0].status,'simulated','no real delivery claimed');
ok(t.frontdeskPage().includes('Record payment'),'front-desk action available');ok(t.marketingPage().includes('messaging-settings-form'),'configurable template editor available');
console.log(`PASS: ${checks} enhanced workflow checks: shared phones, bookable resources, roster, medical capacity, walk-in partial payments, templates and isolation`);
