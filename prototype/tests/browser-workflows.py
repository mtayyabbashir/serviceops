"""Browser smoke test using an about:blank document to avoid restricted network/file URLs."""
from pathlib import Path
from datetime import datetime,timedelta
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]

def next_weekday(offset):
 d=datetime.now()+timedelta(days=offset)
 while d.weekday()==6:d+=timedelta(days=1)
 return d.strftime('%Y-%m-%d')

def run():
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
  page=browser.new_page(viewport={'width':1480,'height':970},device_scale_factor=1)
  errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content('<!doctype html><html><head><meta charset="utf-8" /></head><body><div id="app"></div><div id="modal-root"></div><div id="toast-root"></div></body></html>')
  # Browser storage fake avoids opaque-origin localStorage restrictions in the restricted preview runner.
  page.evaluate("""() => {const store={}; Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v}}})}""")
  page.add_style_tag(content=(root/'assets/styles.css').read_text())
  page.add_script_tag(content=(root/'assets/catalog.js').read_text())
  page.add_script_tag(content=(root/'assets/app.js').read_text())
  assert page.locator('h1').first.inner_text()=='Business overview'
  date=next_weekday(21)
  page.locator('[data-action=new-appointment]').first.click()
  assert page.locator('.modal-head h2').inner_text()=='Create appointment'
  shared=page.evaluate('ServiceOpsDemo.getDemoData().customers[0].phone')
  page.locator('#booking-customer-query').fill(shared)
  assert page.locator('.customer-hit').count()==3, 'Three profiles sharing a phone must be visible'
  page.locator('.customer-hit').nth(1).click()
  assert 'Ayesha Tariq' in page.locator('#booking-selected-customer').inner_text()
  page.locator('#booking-form [name=date]').fill(date)
  page.locator('#booking-form [name=time]').fill('11:00')
  page.locator('#booking-form [name=staffId]').select_option('s1')
  page.locator('#booking-form [name=resourceId]').select_option('r1')
  assert 'Slot available' in page.locator('#booking-availability').inner_text(),page.locator('#booking-availability').inner_text()
  page.screenshot(path=str(root/'preview-booking-v11.png'))
  # Create customer within the booking dialog without wiping booking fields.
  page.locator('[data-action=toggle-inline-customer]').click()
  page.locator('#inline-customer-form [name=name]').fill('Test New Customer')
  page.locator('#inline-customer-form [name=phone]').fill('03005559999')
  page.locator('[data-action=save-inline-customer]').click()
  assert 'Test New Customer' in page.locator('#booking-selected-customer').inner_text()
  assert page.locator('#booking-form [name=date]').input_value()==date
  page.locator('[data-submit=booking-form]').click()
  assert page.locator('.modal-backdrop').count()==0,'Modal should close after successful booking'
  data=page.evaluate('ServiceOpsDemo.getDemoData()')
  booked=[a for a in data['appointments'] if a['customerId']==data['customers'][0]['id'] and a['date']==date and a['time']=='11:00']
  assert booked, 'Booking for newly created inline customer must exist'
  appt=booked[0]
  assert any(x['appointmentId']==appt['id'] for x in data['messageLogs']), 'WhatsApp confirmation log should be created'
  # Booking conflict blocking (doctor is already at 11:00; chair also held).
  page.locator('[data-action=new-appointment]').first.click()
  page.locator('#booking-customer-query').fill('Test New Customer')
  page.locator('.customer-hit').first.click()
  page.locator('#booking-form [name=date]').fill(date)
  page.locator('#booking-form [name=time]').fill('11:00')
  page.locator('#booking-form [name=staffId]').select_option('s1')
  page.locator('#booking-form [name=resourceId]').select_option('r1')
  assert 'unavailable' in page.locator('#booking-availability').get_attribute('class')
  assert 'overlapping' in page.locator('#booking-availability').inner_text()
  page.locator('[data-action=close-modal]').last.click()
  # Front-desk partial payment on an upcoming (not completed) appointment.
  page.locator('[data-nav=frontdesk]').first.click()
  page.locator('[data-input-date]').fill(date)
  rows=page.locator('.data-table tbody tr').filter(has_text='Test New Customer')
  assert rows.count()==1
  rows.locator('[data-frontdesk-payment]').click()
  assert page.locator('.modal-head h2').inner_text()=='Record appointment payment'
  page.locator('#payment-form [name=amount]').fill('1000')
  page.locator('[data-submit=payment-form]').click()
  rows=page.locator('.data-table tbody tr').filter(has_text='Test New Customer')
  assert 'partial' in rows.inner_text().lower()
  assert 'Rs 1,500' in rows.inner_text(),rows.inner_text()
  page.screenshot(path=str(root/'preview-frontdesk-v11.png'))
  rows.locator('[data-frontdesk-payment]').click()
  assert page.locator('#payment-form [name=amount]').input_value()=='1500'
  page.locator('[data-submit=payment-form]').click()
  assert 'Due Rs 0' in page.locator('.data-table tbody tr').filter(has_text='Test New Customer').inner_text()
  # Medical-only setting and a published date override.
  page.locator('[data-nav=settings]').click()
  assert page.locator('[name=allowExtendedShifts]').count()==1
  page.locator('[name=allowExtendedShifts]').check()
  page.locator('[name=maxExtraPatients]').fill('5')
  page.locator('#settings-form [type=submit]').click()
  page.screenshot(path=str(root/'preview-settings-v11.png'))
  page.locator('[data-nav=roster]').click()
  page.locator('[data-action=new-roster-shift]').click()
  page.locator('#roster-shift-form [name=staffId]').select_option('s1')
  page.locator('#roster-shift-form [name=date]').fill(next_weekday(27))
  page.locator('#roster-shift-form [name=extended]').check()
  page.locator('#roster-shift-form [name=extendedEnd]').fill('20:00')
  page.locator('[data-submit=roster-shift-form]').click()
  assert 'Extended until 20:00' in page.locator('#page-content').inner_text()
  page.screenshot(path=str(root/'preview-roster-v11.png'))
  # Template editor and message log.
  page.locator('[data-nav=marketing]').click()
  assert 'Test New Customer' in page.locator('#page-content').inner_text()
  page.locator('[name=whatsappTemplate]').fill('Hello {customer}, your {service} visit is scheduled for {date} at {time}. Ref {booking_reference}.')
  page.locator('#messaging-settings-form [type=submit]').click()
  assert page.locator('[name=whatsappTemplate]').input_value().startswith('Hello {customer}')
  page.screenshot(path=str(root/'preview-messaging-v11.png'))
  # Confirm permission isolation on customer role.
  page.locator('[data-action=toggle-role]').click()
  page.locator('[data-role=customer]').click()
  assert page.locator('[data-nav=roster]').count()==0
  assert page.locator('[data-nav=marketing]').count()==0
  assert not errors,'Unexpected JavaScript errors: '+str(errors)
  print('PASS browser: phone search (3 matches), inline create + retained form, live slot availability, clash rejection, two partial payments, roster extension, configurable template, role isolation')
  browser.close()
if __name__=='__main__':run()
