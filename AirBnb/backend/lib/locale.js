const labels = {
  'Find a home': ['घर खोजें', 'ఇల్లు వెతకండి'],
  'My bookings': ['मेरी बुकिंग', 'నా బుకింగ్‌లు'],
  Wishlists: ['पसंदीदा सूचियाँ', 'కోరికల జాబితాలు'],
  'Host dashboard': ['मेज़बान डैशबोर्ड', 'హోస్ట్ డాష్‌బోర్డ్'],
  'Add home': ['घर जोड़ें', 'ఇల్లు జోడించండి'],
  Inbox: ['संदेश', 'సందేశాలు'],
  Notifications: ['सूचनाएँ', 'నోటిఫికేషన్లు'],
  'Account & support': ['खाता और सहायता', 'ఖాతా మరియు సహాయం'],
  'Sign out': ['साइन आउट', 'సైన్ అవుట్'],
  'Sign in': ['साइन इन', 'సైన్ ఇన్'],
  'Create account': ['खाता बनाएँ', 'ఖాతా సృష్టించండి'],
  'Search stays': ['आवास खोजें', 'వసతులు వెతకండి'],
  'Town or city': ['कस्बा या शहर', 'పట్టణం లేదా నగరం'],
  Guests: ['मेहमान', 'అతిథులు'],
  Dates: ['तारीखें', 'తేదీలు'],
  Filters: ['फ़िल्टर', 'ఫిల్టర్లు'],
  'Check-in': ['चेक-इन', 'చెక్-ఇన్'],
  Checkout: ['चेकआउट', 'చెక్‌అవుట్'],
  'No matching homes': ['कोई घर नहीं मिला', 'సరిపోలే ఇళ్లు లేవు'],
  'No published homes yet': [
    'अभी कोई घर प्रकाशित नहीं हुआ है',
    'ఇంకా ఇళ్లు ప్రచురించలేదు',
  ],
};
const supported = ['en', 'hi', 'te'];
function translate(locale, label) {
  return labels[label]?.[supported.indexOf(locale) - 1] || label;
}
module.exports = { supported, translate };
