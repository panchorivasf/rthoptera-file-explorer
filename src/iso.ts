// ISO 3166-1 country codes. The file name uses the 3-letter code (alpha-3), as
// listed by the UN Statistics Division (M49 / ISO 3166-1 alpha-3).
// The phone's geocoder gives the 2-letter code, which is mapped here; a country
// typed by hand is looked up by (English or Spanish) name.

// alpha-2 : alpha-3 : English short name
const TABLE =
  'AF:AFG:Afghanistan|AX:ALA:Aland Islands|AL:ALB:Albania|DZ:DZA:Algeria|AS:ASM:American Samoa|AD:AND:Andorra|AO:AGO:Angola|AI:AIA:Anguilla|AQ:ATA:Antarctica|AG:ATG:Antigua and Barbuda|AR:ARG:Argentina|AM:ARM:Armenia|AW:ABW:Aruba|AU:AUS:Australia|AT:AUT:Austria|AZ:AZE:Azerbaijan|' +
  'BS:BHS:Bahamas|BH:BHR:Bahrain|BD:BGD:Bangladesh|BB:BRB:Barbados|BY:BLR:Belarus|BE:BEL:Belgium|BZ:BLZ:Belize|BJ:BEN:Benin|BM:BMU:Bermuda|BT:BTN:Bhutan|BO:BOL:Bolivia|BQ:BES:Bonaire, Sint Eustatius and Saba|BA:BIH:Bosnia and Herzegovina|BW:BWA:Botswana|BV:BVT:Bouvet Island|BR:BRA:Brazil|IO:IOT:British Indian Ocean Territory|BN:BRN:Brunei|BG:BGR:Bulgaria|BF:BFA:Burkina Faso|BI:BDI:Burundi|' +
  'CV:CPV:Cabo Verde|KH:KHM:Cambodia|CM:CMR:Cameroon|CA:CAN:Canada|KY:CYM:Cayman Islands|CF:CAF:Central African Republic|TD:TCD:Chad|CL:CHL:Chile|CN:CHN:China|CX:CXR:Christmas Island|CC:CCK:Cocos Islands|CO:COL:Colombia|KM:COM:Comoros|CG:COG:Congo|CD:COD:Democratic Republic of the Congo|CK:COK:Cook Islands|CR:CRI:Costa Rica|CI:CIV:Cote d\'Ivoire|HR:HRV:Croatia|CU:CUB:Cuba|CW:CUW:Curacao|CY:CYP:Cyprus|CZ:CZE:Czechia|' +
  'DK:DNK:Denmark|DJ:DJI:Djibouti|DM:DMA:Dominica|DO:DOM:Dominican Republic|EC:ECU:Ecuador|EG:EGY:Egypt|SV:SLV:El Salvador|GQ:GNQ:Equatorial Guinea|ER:ERI:Eritrea|EE:EST:Estonia|SZ:SWZ:Eswatini|ET:ETH:Ethiopia|' +
  'FK:FLK:Falkland Islands|FO:FRO:Faroe Islands|FJ:FJI:Fiji|FI:FIN:Finland|FR:FRA:France|GF:GUF:French Guiana|PF:PYF:French Polynesia|TF:ATF:French Southern Territories|' +
  'GA:GAB:Gabon|GM:GMB:Gambia|GE:GEO:Georgia|DE:DEU:Germany|GH:GHA:Ghana|GI:GIB:Gibraltar|GR:GRC:Greece|GL:GRL:Greenland|GD:GRD:Grenada|GP:GLP:Guadeloupe|GU:GUM:Guam|GT:GTM:Guatemala|GG:GGY:Guernsey|GN:GIN:Guinea|GW:GNB:Guinea-Bissau|GY:GUY:Guyana|' +
  'HT:HTI:Haiti|HM:HMD:Heard Island and McDonald Islands|VA:VAT:Holy See|HN:HND:Honduras|HK:HKG:Hong Kong|HU:HUN:Hungary|IS:ISL:Iceland|IN:IND:India|ID:IDN:Indonesia|IR:IRN:Iran|IQ:IRQ:Iraq|IE:IRL:Ireland|IM:IMN:Isle of Man|IL:ISR:Israel|IT:ITA:Italy|' +
  'JM:JAM:Jamaica|JP:JPN:Japan|JE:JEY:Jersey|JO:JOR:Jordan|KZ:KAZ:Kazakhstan|KE:KEN:Kenya|KI:KIR:Kiribati|KP:PRK:North Korea|KR:KOR:South Korea|XK:XKX:Kosovo|KW:KWT:Kuwait|KG:KGZ:Kyrgyzstan|' +
  'LA:LAO:Laos|LV:LVA:Latvia|LB:LBN:Lebanon|LS:LSO:Lesotho|LR:LBR:Liberia|LY:LBY:Libya|LI:LIE:Liechtenstein|LT:LTU:Lithuania|LU:LUX:Luxembourg|MO:MAC:Macao|MG:MDG:Madagascar|MW:MWI:Malawi|MY:MYS:Malaysia|MV:MDV:Maldives|ML:MLI:Mali|MT:MLT:Malta|MH:MHL:Marshall Islands|MQ:MTQ:Martinique|MR:MRT:Mauritania|MU:MUS:Mauritius|YT:MYT:Mayotte|MX:MEX:Mexico|FM:FSM:Micronesia|MD:MDA:Moldova|MC:MCO:Monaco|MN:MNG:Mongolia|ME:MNE:Montenegro|MS:MSR:Montserrat|MA:MAR:Morocco|MZ:MOZ:Mozambique|MM:MMR:Myanmar|' +
  'NA:NAM:Namibia|NR:NRU:Nauru|NP:NPL:Nepal|NL:NLD:Netherlands|NC:NCL:New Caledonia|NZ:NZL:New Zealand|NI:NIC:Nicaragua|NE:NER:Niger|NG:NGA:Nigeria|NU:NIU:Niue|NF:NFK:Norfolk Island|MK:MKD:North Macedonia|MP:MNP:Northern Mariana Islands|NO:NOR:Norway|OM:OMN:Oman|' +
  'PK:PAK:Pakistan|PW:PLW:Palau|PS:PSE:Palestine|PA:PAN:Panama|PG:PNG:Papua New Guinea|PY:PRY:Paraguay|PE:PER:Peru|PH:PHL:Philippines|PN:PCN:Pitcairn|PL:POL:Poland|PT:PRT:Portugal|PR:PRI:Puerto Rico|QA:QAT:Qatar|RE:REU:Reunion|RO:ROU:Romania|RU:RUS:Russia|RW:RWA:Rwanda|' +
  'BL:BLM:Saint Barthelemy|SH:SHN:Saint Helena|KN:KNA:Saint Kitts and Nevis|LC:LCA:Saint Lucia|MF:MAF:Saint Martin|PM:SPM:Saint Pierre and Miquelon|VC:VCT:Saint Vincent and the Grenadines|WS:WSM:Samoa|SM:SMR:San Marino|ST:STP:Sao Tome and Principe|SA:SAU:Saudi Arabia|SN:SEN:Senegal|RS:SRB:Serbia|SC:SYC:Seychelles|SL:SLE:Sierra Leone|SG:SGP:Singapore|SX:SXM:Sint Maarten|SK:SVK:Slovakia|SI:SVN:Slovenia|SB:SLB:Solomon Islands|SO:SOM:Somalia|ZA:ZAF:South Africa|GS:SGS:South Georgia and the South Sandwich Islands|SS:SSD:South Sudan|ES:ESP:Spain|LK:LKA:Sri Lanka|SD:SDN:Sudan|SR:SUR:Suriname|SJ:SJM:Svalbard and Jan Mayen|SE:SWE:Sweden|CH:CHE:Switzerland|SY:SYR:Syria|' +
  'TW:TWN:Taiwan|TJ:TJK:Tajikistan|TZ:TZA:Tanzania|TH:THA:Thailand|TL:TLS:Timor-Leste|TG:TGO:Togo|TK:TKL:Tokelau|TO:TON:Tonga|TT:TTO:Trinidad and Tobago|TN:TUN:Tunisia|TR:TUR:Turkey|TM:TKM:Turkmenistan|TC:TCA:Turks and Caicos Islands|TV:TUV:Tuvalu|UG:UGA:Uganda|UA:UKR:Ukraine|AE:ARE:United Arab Emirates|GB:GBR:United Kingdom|US:USA:United States|UM:UMI:United States Minor Outlying Islands|UY:URY:Uruguay|UZ:UZB:Uzbekistan|' +
  'VU:VUT:Vanuatu|VE:VEN:Venezuela|VN:VNM:Vietnam|VG:VGB:British Virgin Islands|VI:VIR:US Virgin Islands|WF:WLF:Wallis and Futuna|EH:ESH:Western Sahara|YE:YEM:Yemen|ZM:ZMB:Zambia|ZW:ZWE:Zimbabwe';

// extra spellings (lower case, no accents): English variants and Spanish names
const ALIASES: Record<string, string> = {
  'united states of america': 'US', usa: 'US', 'estados unidos': 'US', eeuu: 'US', uk: 'GB', 'great britain': 'GB', 'reino unido': 'GB', england: 'GB',
  scotland: 'GB', wales: 'GB', 'russian federation': 'RU', rusia: 'RU', alemania: 'DE', brasil: 'BR', 'cote divoire': 'CI', 'ivory coast': 'CI',
  'czech republic': 'CZ', chequia: 'CZ', 'republica checa': 'CZ', holland: 'NL', 'paises bajos': 'NL', turkiye: 'TR', turquia: 'TR', 'south korea': 'KR',
  'republic of korea': 'KR', 'corea del sur': 'KR', 'corea del norte': 'KP', burma: 'MM', 'republica dominicana': 'DO', mexico: 'MX', peru: 'PE',
  'nueva zelanda': 'NZ', 'nueva zelandia': 'NZ', espana: 'ES', francia: 'FR', italia: 'IT', suiza: 'CH', suecia: 'SE', noruega: 'NO', dinamarca: 'DK',
  finlandia: 'FI', irlanda: 'IE', belgica: 'BE', grecia: 'GR', japon: 'JP', china: 'CN', egipto: 'EG', marruecos: 'MA', sudafrica: 'ZA',
  'costa rica': 'CR', panama: 'PA', canada: 'CA', bolivia: 'BO', ecuador: 'EC', colombia: 'CO', venezuela: 'VE', uruguay: 'UY', paraguay: 'PY',
  'viet nam': 'VN', laos: 'LA', 'timor leste': 'TL', 'east timor': 'TL', swaziland: 'SZ', macedonia: 'MK', 'cape verde': 'CV', palestina: 'PS',
};

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const A2_TO_A3: Record<string, string> = {};
const A3_TO_A2: Record<string, string> = {};
const NAME_TO_A2: Record<string, string> = {};
for (const row of TABLE.split('|')) {
  const [a2, a3, ...rest] = row.split(':');
  const name = rest.join(':');
  A2_TO_A3[a2] = a3;
  A3_TO_A2[a3] = a2;
  NAME_TO_A2[fold(name)] = a2;
}
for (const [k, v] of Object.entries(ALIASES)) NAME_TO_A2[fold(k)] = v;

// 2-letter code (from the geocoder) -> 3-letter code, or null
export function iso3FromIso2(code: string | null | undefined): string | null {
  return (code && A2_TO_A3[code.toUpperCase()]) || null;
}

// What the user typed in the Country field -> 3-letter code, or null.
// Accepts a name (English or Spanish), a 2-letter or a 3-letter code.
export function iso3FromName(text: string | null | undefined): string | null {
  const t = (text || '').trim();
  if (!t) return null;
  if (/^[A-Za-z]{3}$/.test(t) && A3_TO_A2[t.toUpperCase()]) return t.toUpperCase();
  if (/^[A-Za-z]{2}$/.test(t) && A2_TO_A3[t.toUpperCase()]) return A2_TO_A3[t.toUpperCase()];
  const a2 = NAME_TO_A2[fold(t)];
  return a2 ? A2_TO_A3[a2] : null;
}
