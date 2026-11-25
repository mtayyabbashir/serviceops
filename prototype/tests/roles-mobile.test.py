from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
 pg=browser.new_page(viewport={'width':1440,'height':920},device_scale_factor=1)
 errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
 pg.set_content('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><div id="modal-root"></div><div id="toast-root"></div></body></html>')
 pg.evaluate("() => {const v={};Object.defineProperty(window,'localStorage',{value:{getItem:k=>v[k]??null,setItem:(k,x)=>v[k]=x},configurable:true})}")
 pg.add_style_tag(content=(root/'assets/styles.css').read_text())
 pg.add_script_tag(content=(root/'assets/catalog.js').read_text())
 pg.add_script_tag(content=(root/'assets/app.js').read_text())
 pg.locator('[data-nav="permissions"]').first.click()
 assert pg.locator('h1').inner_text()=='User roles & permissions'
 pg.screenshot(path=str(root/'preview-roles-v12.png'))
 pg.locator('[data-action="new-role"]').click()
 pg.locator('#role-editor-form [name="name"]').fill('Mobile Desk Assistant')
 pg.locator('#role-editor-form [name="viewMode"]').select_option('mobile')
 pg.locator('#role-editor-form [name="scope"]').select_option('branch')
 pg.locator('#role-editor-form [name="permissions"][value="edit_appointment"]').check()
 pg.locator('#role-editor-form [name="permissions"][value="edit_customer"]').check()
 pg.locator('[data-submit="role-editor-form"]').click()
 roles=pg.evaluate('ServiceOpsDemo.getDemoData().customRoles')
 assert len(roles)==1 and roles[0]['name']=='Mobile Desk Assistant'
 assert roles[0]['permissions']==['edit_appointment','edit_customer']
 role_id=roles[0]['id']
 pg.locator('[data-nav="staff"]').first.click()
 pg.locator('[data-action="new-staff"]').click()
 pg.locator('#editor-form [name="name"]').fill('Testing Booking User')
 pg.locator('#editor-form [name="email"]').fill('booking@example.test')
 pg.locator('#editor-form [name="role"]').select_option(role_id)
 pg.locator('#editor-form [name="branchId"]').select_option('b1')
 pg.locator('[data-submit="editor-form"]').click()
 user=next(x for x in pg.evaluate('ServiceOpsDemo.getDemoData().staff') if x['name']=='Testing Booking User')
 assert user['role']==role_id
 pg.locator('.data-table tr').filter(has_text='Testing Booking User').locator('[data-acting-user]').click()
 assert pg.locator('h1').inner_text()=='Quick Booking'
 assert pg.locator('.nav-link').count()==1
 pg.evaluate('ServiceOpsDemo.navigate("payments")')
 assert pg.locator('h1').inner_text()=='Quick Booking'
 pg.screenshot(path=str(root/'preview-quickbook-v12.png'))
 pg.set_viewport_size({'width':390,'height':844})
 pg.wait_for_timeout(400)
 pg.screenshot(path=str(root/'preview-mobile-booking-v12.png'))
 pg.locator('.quick-primary').click()
 assert pg.locator('.modal-head h2').inner_text()=='Create appointment'
 assert pg.locator('#booking-form [name="branchId"] option').count()==1
 phone=pg.evaluate('ServiceOpsDemo.getDemoData().customers[0].phone')
 pg.locator('#booking-customer-query').fill(phone)
 assert pg.locator('.customer-hit').count()==3
 assert not errors,errors
 print('PASS: create role, assign permissions, create user, preview role, restricted navigation, branch scoping, mobile layout and customer search')
 browser.close()
