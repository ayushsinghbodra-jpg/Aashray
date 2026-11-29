const test = require('node:test');
const assert = require('node:assert/strict');
const {listingDetails,applyFilters} = require('../lib/discovery');
const {quote} = require('../lib/domain');
test('host inputs retain only approximate coordinates and approved amenities',()=>{
  assert.deepEqual(listingDetails({latitude:'12.3456',longitude:'76.5432',amenities:['Kitchen','Kitchen']}),{point:{type:'Point',coordinates:[76.54,12.35]},amenities:['Kitchen']});
  assert.throws(()=>listingDetails({latitude:'99',longitude:'0'}));
  assert.throws(()=>listingDetails({amenities:{$ne:null}}));
});
test('price and amenity filters combine with deterministic sort',()=>{
  const f={};
  assert.deepEqual(applyFilters(f,{minPrice:'25',maxPrice:'50',sort:'price-low',amenities:'Wi-Fi'}),{nightlyMinor:1,_id:-1});
  assert.deepEqual(f,{nightlyMinor:{$gte:2500,$lte:5000},amenities:{$all:['Wi-Fi']}});
  assert.throws(()=>applyFilters({}, {minPrice:'100', maxPrice:'1'}));
});
test('server quote discounts nightly subtotal once and itemizes fees and tax',()=>{
  const h={timezone:'Asia/Kolkata',capacity:2,nightlyMinor:12345,weeklyDiscount:10,cleaningMinor:5000,serviceMinor:1000};
  const input={checkInDate:'2090-06-01',checkOutDate:'2090-06-08',numberOfGuests:1};
  const previous=process.env.STAYS_GST_BPS;
  try {
    process.env.STAYS_GST_BPS='500';
    const s=quote(h,input).snapshot;
    assert.deepEqual([s.subtotalMinor,s.discountMinor,s.gstMinor,s.totalMinor],[86415,8642,4189,87962]);
    assert.throws(()=>quote({...h,maxStay:6},input));
  } finally {if(previous===undefined)delete process.env.STAYS_GST_BPS;else process.env.STAYS_GST_BPS=previous;}
});
test('flexible weekends keep adjacent Friday and Saturday nights through month end',()=>{
  const {flexibleRanges,monthDays}=require('../lib/calendar');
  const feb=monthDays('2028-02');
  assert.equal(feb.at(-1),'2028-02-29');
  const ranges=flexibleRanges({flexible:'weekend',month:'2026-07'},new Date('2026-07-29'));
  assert.deepEqual(ranges,[['2026-07-31','2026-08-01']]);
});

test('guest composition enforces occupancy and the pet policy',()=>{
  const {partyOf}=require('../lib/domain');
  assert.deepEqual(partyOf({adults:'2',children:'1',infants:'1',pets:'2'}),{guests:4,party:{adults:2,children:1,infants:1,pets:2}});
  assert.throws(()=>partyOf({adults:'2',numberOfGuests:'1'}));
  assert.throws(()=>quote({timezone:'UTC',capacity:2,maxPets:0},{checkInDate:'2090-01-01',checkOutDate:'2090-01-02',pets:'1'}));
});
