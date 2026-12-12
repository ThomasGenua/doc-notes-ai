import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import {it} from 'node:test';
import {checkoutPayload, portalPayload} from './us-payload.js';

const url = (s:string) => 'https://app.example.test/app?billing='+s;
const user_id = randomUUID();
const payload = {mode:'subscription' as const, currency:'usd', client_reference_id:user_id, customer_email:'doctor@example.test',
  line_items:[{price:'price_fixture', quantity:1}], metadata:{user_id},subscription_data:{metadata:{user_id}},
  success_url:url('success')+'&session_id={CHECKOUT_SESSION_ID}',cancel_url:url('cancelled')};
it('permits subscription checkout and portal account fields',()=>{
  assert.deepEqual(checkoutPayload('US',payload,url),payload);
  const portal={customer:'cus_fixture',return_url:url('portal')};
  assert.deepEqual(portalPayload('US',portal,url('portal')),portal);
});
it('rejects unknown, free-text and nested invoice fields in US checkout',()=>{
  for (const extra of [{currency:'cad'}, {currency:undefined}, {metadata:{patient_name:'fixture'}},{metadata:{user_id:'clinical text'}},
    {subscription_data:{metadata:{user_id},description:'fixture'}},{invoice_creation:{enabled:true}},
    {line_items:[{price_data:{product_data:{name:'synthetic note'}}}]},{cancel_url:url('cancelled')+'&note=fixture'}]) {
    const input={...payload,...extra} as typeof payload;
    assert.throws(()=>checkoutPayload('US',input,url));
    assert.equal(checkoutPayload('CA',input,url),input);
  }
  const portal={customer:'cus_fixture',return_url:url('portal')+'&note=fixture'};
  assert.throws(()=>portalPayload('US',portal,url('portal')));
});
