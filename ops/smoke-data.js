// Executed only in the release smoke test's disposable database.
const homeId=new ObjectId(),bookingId=new ObjectId();
db.bookings.insertOne({_id:bookingId,homeId,userId:new ObjectId(),status:'confirmed',
  checkInDate:ISODate('2090-01-01'),checkOutDate:ISODate('2090-01-03'),
  snapshot:{houseName:'Recovery fixture',currency:'INR',totalMinor:20000}});
db.nights.insertMany(['2090-01-01','2090-01-02'].map(day=>({homeId,day,bookingId})));
for(let i=0;i<200;i++)db.homes.insertOne({hostId:new ObjectId(),houseName:'Sample '+i,location:'Goa',nightlyMinor:10000,currency:'INR',status:'published',timezone:'Asia/Kolkata',capacity:2});
const photos=['Balcony','Courtyard'].map(caption=>({_id:new ObjectId(),url:'https://example.test/'+caption,public_id:caption,caption}));
db.homes.insertOne({_id:homeId,photos,photo:{url:photos[0].url,public_id:photos[0].public_id}});
// Simulate a crash after a late capture was recorded and its refund enqueued.
const lateBooking=new ObjectId(),paymentId='pay_restorefixture';
db.bookings.insertOne({_id:lateBooking,homeId,userId:new ObjectId(),status:'expired',holdUntil:new Date(0),checkInDate:ISODate('2090-02-01'),checkOutDate:ISODate('2090-02-02'),snapshot:{currency:'INR',totalMinor:15000}});
db.paymentcaptures.insertOne({_id:paymentId,bookingId:lateBooking,amount:15000,state:'refund-pending'});
db.jobs.insertOne({kind:'refund',payload:{paymentId},due:ISODate('2090-01-01'),attempts:1});
