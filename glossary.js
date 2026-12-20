/* build 4.6: type a name in English and the Hindi, Urdu and Arabic boxes fill in, from this built-in list of
   site words (no outside service is used). Whole names are looked up first, then word by word; a name with a
   word that is not on the list is left for you to type. Always check before saving. */
const GLOSSARY_PHRASES = {
  'housekeeping': ['सफ़ाई', 'صفائی', 'التنظيف'],
  'house keeping': ['सफ़ाई', 'صفائی', 'التنظيف'],
  'cleaning': ['सफ़ाई', 'صفائی', 'التنظيف'],
  'shuttering': ['शटरिंग', 'شٹرنگ', 'الشدة الخشبية'],
  'formwork': ['फ़ॉर्मवर्क', 'فارم ورک', 'القوالب'],
  'rebar fixing': ['सरिया बाँधना', 'سریا باندھنا', 'تركيب حديد التسليح'],
  'steel fixing': ['सरिया बाँधना', 'سریا باندھنا', 'تركيب حديد التسليح'],
  'concrete pouring': ['कंक्रीट डालना', 'کنکریٹ ڈالنا', 'صب الخرسانة'],
  'concreting': ['कंक्रीट डालना', 'کنکریٹ ڈالنا', 'صب الخرسانة'],
  'blockwork': ['ब्लॉक का काम', 'بلاک کا کام', 'أعمال البلوك'],
  'block work': ['ब्लॉक का काम', 'بلاک کا کام', 'أعمال البلوك'],
  'brickwork': ['ईंट का काम', 'اینٹ کا کام', 'أعمال الطوب'],
  'plastering': ['प्लास्टर', 'پلستر', 'اللياسة'],
  'painting': ['पेंटिंग', 'رنگ کاری', 'الدهان'],
  'tiling': ['टाइल लगाना', 'ٹائل لگانا', 'تركيب البلاط'],
  'floor tiling': ['फ़र्श पर टाइल', 'فرش پر ٹائل', 'تبليط الأرضيات'],
  'wall tiling': ['दीवार पर टाइल', 'دیوار پر ٹائل', 'تبليط الجدران'],
  'screed': ['स्क्रीड', 'اسکریڈ', 'الصبة الأرضية'],
  'floor screed': ['फ़र्श स्क्रीड', 'فرش اسکریڈ', 'صبة الأرضية'],
  'waterproofing': ['वॉटरप्रूफ़िंग', 'واٹر پروفنگ', 'العزل المائي'],
  'excavation': ['खुदाई', 'کھدائی', 'الحفر'],
  'backfilling': ['भराई', 'بھرائی', 'الردم'],
  'backfill': ['भराई', 'بھرائی', 'الردم'],
  'scaffolding': ['मचान', 'سہاروں کا کام', 'السقالات'],
  'material shifting': ['सामान ढोना', 'سامان منتقل کرنا', 'نقل المواد'],
  'material handling': ['सामान ढोना', 'سامان منتقل کرنا', 'مناولة المواد'],
  'loading and unloading': ['लादना और उतारना', 'لادنا اور اتارنا', 'التحميل والتنزيل'],
  'false ceiling': ['फ़ॉल्स सीलिंग', 'فالس سیلنگ', 'السقف المعلق'],
  'gypsum ceiling': ['जिप्सम सीलिंग', 'جپسم سیلنگ', 'سقف الجبس'],
  'carpentry': ['बढ़ईगिरी', 'بڑھئی کا کام', 'النجارة'],
  'welding': ['वेल्डिंग', 'ویلڈنگ', 'اللحام'],
  'plumbing': ['प्लंबिंग', 'پلمبنگ', 'السباكة'],
  'electrical works': ['बिजली का काम', 'بجلی کا کام', 'الأعمال الكهربائية'],
  'curing': ['तराई', 'ترائی', 'المعالجة بالماء'],
  'grouting': ['ग्राउटिंग', 'گراؤٹنگ', 'الحقن'],
  'insulation': ['इन्सुलेशन', 'انسولیشن', 'العزل'],
  'landscaping': ['लैंडस्केपिंग', 'لینڈ اسکیپنگ', 'تنسيق الحدائق'],
  'paving': ['पेविंग', 'پیونگ', 'الرصف'],
  'interlock paving': ['इंटरलॉक पेविंग', 'انٹرلاک پیونگ', 'رصف الإنترلوك'],
  'kerb stone': ['कर्ब स्टोन', 'کرب اسٹون', 'حجر الرصيف'],
  'dismantling': ['खोलना', 'کھولنا', 'الفك'],
  'demolition': ['तोड़फोड़', 'توڑ پھوڑ', 'الهدم'],
  'debris removal': ['मलबा हटाना', 'ملبہ ہٹانا', 'إزالة المخلفات'],
  'snagging': ['कमियाँ ठीक करना', 'خامیاں ٹھیک کرنا', 'معالجة الملاحظات'],
  'surveying': ['सर्वे', 'سروے', 'المساحة'],
  'marking': ['निशान लगाना', 'نشان لگانا', 'التخطيط'],
  'core cutting': ['कोर कटिंग', 'کور کٹنگ', 'قص القلب'],
  'chiseling': ['छेनी का काम', 'چھینی کا کام', 'النقر'],
  'block laying': ['ब्लॉक बिछाना', 'بلاک بچھانا', 'بناء البلوك'],
  'stone cladding': ['पत्थर क्लैडिंग', 'پتھر کلیڈنگ', 'تكسية الحجر'],
  'glazing': ['काँच लगाना', 'شیشہ لگانا', 'تركيب الزجاج'],
  'door fixing': ['दरवाज़ा लगाना', 'دروازہ لگانا', 'تركيب الأبواب'],
  'window fixing': ['खिड़की लगाना', 'کھڑکی لگانا', 'تركيب النوافذ'],
  'skimming': ['स्किमिंग', 'اسکمنگ', 'المعجون'],
  'putty': ['पुट्टी', 'پٹی', 'المعجون'],
  'cable pulling': ['केबल खींचना', 'کیبل کھینچنا', 'سحب الكابلات'],
  'conduit laying': ['कंड्यूट बिछाना', 'کنڈیوٹ بچھانا', 'تمديد المواسير'],
  'duct installation': ['डक्ट लगाना', 'ڈکٹ لگانا', 'تركيب مجاري الهواء'],
  'piling': ['पाइलिंग', 'پائلنگ', 'الخوازيق'],
  'compaction': ['दबाई', 'دبائی', 'الدمك'],
  'mesh fixing': ['जाली लगाना', 'جالی لگانا', 'تركيب الشبك'],
  'tie beam': ['टाई बीम', 'ٹائی بیم', 'الميدة'],
  'slab': ['स्लैब', 'سلیب', 'البلاطة'],
  'column': ['कॉलम', 'کالم', 'العمود'],
  'beam': ['बीम', 'بیم', 'الجسر'],
  'wall': ['दीवार', 'دیوار', 'الجدار'],
  'staircase': ['सीढ़ी', 'سیڑھی', 'الدرج'],
  'facade': ['अग्रभाग', 'فساد', 'الواجهة']
};
const GLOSSARY_WORDS = {
  floor: ['फ़र्श', 'فرش', 'الأرضيات'], wall: ['दीवार', 'دیوار', 'الجدران'], walls: ['दीवारें', 'دیواریں', 'الجدران'], ceiling: ['छत', 'چھت', 'السقف'],
  roof: ['छत', 'چھت', 'السطح'], slab: ['स्लैब', 'سلیب', 'البلاطة'], column: ['कॉलम', 'کالم', 'الأعمدة'], columns: ['कॉलम', 'کالم', 'الأعمدة'],
  beam: ['बीम', 'بیم', 'الجسور'], beams: ['बीम', 'بیم', 'الجسور'], stair: ['सीढ़ी', 'سیڑھی', 'الدرج'], stairs: ['सीढ़ियाँ', 'سیڑھیاں', 'الدرج'],
  external: ['बाहरी', 'بیرونی', 'الخارجية'], internal: ['अंदरूनी', 'اندرونی', 'الداخلية'], basement: ['तहखाना', 'تہہ خانہ', 'القبو'],
  podium: ['पोडियम', 'پوڈیم', 'المنصة'], foundation: ['नींव', 'بنیاد', 'الأساسات'], footing: ['फ़ुटिंग', 'فٹنگ', 'القواعد'],
  concrete: ['कंक्रीट', 'کنکریٹ', 'الخرسانة'], steel: ['स्टील', 'اسٹیل', 'الحديد'], rebar: ['सरिया', 'سریا', 'حديد التسليح'],
  block: ['ब्लॉक', 'بلاک', 'البلوك'], blocks: ['ब्लॉक', 'بلاک', 'البلوك'], tile: ['टाइल', 'ٹائل', 'البلاط'], tiles: ['टाइलें', 'ٹائلیں', 'البلاط'],
  marble: ['संगमरमर', 'سنگ مرمر', 'الرخام'], granite: ['ग्रेनाइट', 'گرینائٹ', 'الجرانيت'], stone: ['पत्थर', 'پتھر', 'الحجر'],
  gypsum: ['जिप्सम', 'جپسم', 'الجبس'], paint: ['पेंट', 'پینٹ', 'الدهان'], painting: ['पेंटिंग', 'رنگ کاری', 'الدهان'],
  plaster: ['प्लास्टर', 'پلستر', 'اللياسة'], plastering: ['प्लास्टर', 'پلستر', 'اللياسة'], screed: ['स्क्रीड', 'اسکریڈ', 'الصبة'],
  pipe: ['पाइप', 'پائپ', 'المواسير'], pipes: ['पाइप', 'پائپ', 'المواسير'], cable: ['केबल', 'کیبل', 'الكابلات'], cables: ['केबल', 'کیبل', 'الكابلات'],
  door: ['दरवाज़ा', 'دروازہ', 'الأبواب'], doors: ['दरवाज़े', 'دروازے', 'الأبواب'], window: ['खिड़की', 'کھڑکی', 'النوافذ'], windows: ['खिड़कियाँ', 'کھڑکیاں', 'النوافذ'],
  glass: ['काँच', 'شیشہ', 'الزجاج'], material: ['सामान', 'سامان', 'المواد'], materials: ['सामान', 'سامان', 'المواد'], debris: ['मलबा', 'ملبہ', 'المخلفات'],
  site: ['साइट', 'سائٹ', 'الموقع'], area: ['क्षेत्र', 'علاقہ', 'المنطقة'], road: ['सड़क', 'سڑک', 'الطريق'], drain: ['नाली', 'نالی', 'التصريف'],
  fixing: ['लगाना', 'لگانا', 'تركيب'], installation: ['लगाना', 'لگانا', 'تركيب'], laying: ['बिछाना', 'بچھانا', 'تمديد'], pouring: ['डालना', 'ڈالنا', 'صب'],
  cutting: ['काटना', 'کاٹنا', 'قص'], cleaning: ['सफ़ाई', 'صفائی', 'تنظيف'], shifting: ['ढोना', 'منتقل کرنا', 'نقل'], removal: ['हटाना', 'ہٹانا', 'إزالة'],
  repair: ['मरम्मत', 'مرمت', 'إصلاح'], repairs: ['मरम्मत', 'مرمت', 'إصلاح'], tiling: ['टाइल लगाना', 'ٹائل لگانا', 'تبليط'],
  waterproofing: ['वॉटरप्रूफ़िंग', 'واٹر پروفنگ', 'العزل المائي'], insulation: ['इन्सुलेशन', 'انسولیشن', 'العزل'], works: ['काम', 'کام', 'أعمال'],
  work: ['काम', 'کام', 'أعمال'], and: ['और', 'اور', 'و'], of: ['का', 'کا', ''], first: ['पहला', 'پہلا', 'الأول'], second: ['दूसरा', 'دوسرا', 'الثاني'],
  coat: ['कोट', 'کوٹ', 'طبقة'], final: ['अंतिम', 'آخری', 'النهائي'], primer: ['प्राइमर', 'پرائمر', 'الأساس']
};
// Fill each empty language box from the English name; returns the languages filled
function glossFill(en){
  const key = String(en || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if(!key) return null;
  if(GLOSSARY_PHRASES[key]) return { hi: GLOSSARY_PHRASES[key][0], ur: GLOSSARY_PHRASES[key][1], ar: GLOSSARY_PHRASES[key][2] };
  const words = key.split(' ');
  if(!words.every((w) => GLOSSARY_WORDS[w] || GLOSSARY_PHRASES[w])) return null;
  const get = (w, i) => (GLOSSARY_WORDS[w] || GLOSSARY_PHRASES[w])[i];
  // Hindi and Urdu keep the English order (floor tiling: फ़र्श टाइल लगाना); Arabic puts the action first (تبليط الأرضيات)
  return { hi: words.map((w) => get(w, 0)).filter(Boolean).join(' '), ur: words.map((w) => get(w, 1)).filter(Boolean).join(' '),
           ar: words.slice().reverse().map((w) => get(w, 2)).filter(Boolean).join(' ') };
}
// Wire an English box to the other language boxes: they follow it until someone types in them
function glossBind(enInput, boxes){
  if(!enInput) return;
  Object.values(boxes).forEach((b) => { if(b){ if(b.value.trim()) b.dataset.own = '1'; b.addEventListener('input', () => { b.dataset.own = b.value.trim() ? '1' : ''; }); } });
  const run = () => { const g = glossFill(enInput.value);
    Object.entries(boxes).forEach(([k, b]) => { if(!b || b.dataset.own === '1') return; b.value = g && g[k] ? g[k] : ''; b.classList.toggle('autov', !!(g && g[k])); }); };
  enInput.addEventListener('input', run);
}
