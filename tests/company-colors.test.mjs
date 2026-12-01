import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultCompanyColor, resolveCompanyColor } from '../lib/company-colors.ts';
test('preserves the established agenda colors until a company chooses another',()=>{
 assert.equal(defaultCompanyColor('Wipala'),'#64b876');assert.equal(defaultCompanyColor('The Pink Stuff'),'#ed4b9b');assert.equal(defaultCompanyColor('Origen'),'#4ba3c7');
});
test('selected company colors apply consistently across spelling aliases and fall back safely',()=>{
 const colors={wipala:'#a48bde','the pink stuff':'#58bcb0'};
 for(const name of ['Wipala','Wipala Snacks',' WIPALA '])assert.equal(resolveCompanyColor(name,colors),'#a48bde');
 assert.equal(resolveCompanyColor('The Pink Stuff',colors),'#58bcb0');
 assert.equal(resolveCompanyColor('Otra',{'otra':'invalid'}),'#4ba3c7');
});
