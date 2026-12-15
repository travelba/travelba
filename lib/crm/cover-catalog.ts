/**
 * Ville d’abord, pays ensuite.
 * Chaque photo a été regardée : pas de paysage générique recopié sur un autre pays.
 * Un pays sans photo vérifiée n’emprunte pas celle d’une ville : il a sa propre image
 * générée (`photo-country-{code}`), le même chemin que `photo-city-{lieu}`.
 */

export type CityCover = { country: string; photo: string | null };

const COUNTRIES: Array<[code: string, photo: string | null, names: string[]]> = [
  ["af", null, ["afghanistan"]],
  ["za", null, ["afrique du sud", "south africa"]],
  ["al", null, ["albanie", "albania"]],
  ["dz", null, ["algerie", "algeria"]],
  ["de", "photo-1467269204594-9661b134dd2b", ["allemagne", "germany"]],
  ["ad", null, ["andorre", "andorra"]],
  ["ao", null, ["angola"]],
  ["ag", null, ["antigua et barbuda", "antigua"]],
  ["sa", "photo-1580418827493-f2b22c0a76cb", ["arabie saoudite", "saudi arabia"]],
  ["ar", "photo-1589909202802-8f4aadce1849", ["argentine", "argentina"]],
  ["am", null, ["armenie", "armenia"]],
  ["au", "photo-1506973035872-a4ec16b8e8d9", ["australie", "australia"]],
  ["at", "photo-1516550893923-42d28e5677af", ["autriche", "austria"]],
  ["az", null, ["azerbaidjan", "azerbaijan"]],
  ["bs", null, ["bahamas"]],
  ["bh", null, ["bahrein", "bahrain"]],
  ["bd", null, ["bangladesh"]],
  ["bb", null, ["barbade", "barbados"]],
  ["be", null, ["belgique", "belgium"]],
  ["bz", null, ["belize"]],
  ["bj", null, ["benin"]],
  ["bt", null, ["bhoutan", "bhutan"]],
  ["by", null, ["bielorussie", "belarus"]],
  ["mm", null, ["birmanie", "myanmar"]],
  ["bo", null, ["bolivie", "bolivia"]],
  ["ba", null, ["bosnie herzegovine", "bosnie", "bosnia"]],
  ["bw", null, ["botswana"]],
  ["br", "photo-1483729558449-99ef09a8c325", ["bresil", "brazil"]],
  ["bn", null, ["brunei"]],
  ["bg", null, ["bulgarie", "bulgaria"]],
  ["bf", null, ["burkina faso", "burkina"]],
  ["bi", null, ["burundi"]],
  ["kh", null, ["cambodge", "cambodia"]],
  ["cm", null, ["cameroun", "cameroon"]],
  ["ca", "photo-1503614472-8c93d56e92ce", ["canada"]],
  ["cv", null, ["cap vert", "cape verde"]],
  ["cf", null, ["centrafrique"]],
  ["cl", null, ["chili", "chile"]],
  ["cn", "photo-1508804185872-d7badad00f7d", ["chine", "china"]],
  ["cy", null, ["chypre", "cyprus"]],
  ["co", null, ["colombie", "colombia"]],
  ["km", null, ["comores", "comoros"]],
  ["cg", null, ["congo"]],
  ["cd", null, ["republique democratique du congo", "rdc"]],
  ["kr", null, ["coree du sud", "south korea"]],
  ["kp", null, ["coree du nord", "north korea"]],
  ["cr", "photo-1687304527563-74c180d8ced7", ["costa rica"]],
  ["ci", null, ["cote d ivoire", "ivory coast"]],
  ["hr", "photo-1555990793-da11153b2473", ["croatie", "croatia"]],
  ["cu", "photo-1500759285222-a95626b934cb", ["cuba"]],
  ["dk", null, ["danemark", "denmark"]],
  ["dj", null, ["djibouti"]],
  ["dm", null, ["dominique", "dominica"]],
  ["eg", "photo-1539768942893-daf53e448371", ["egypte", "egypt"]],
  ["ae", "photo-1518684079-3c830dcef090", ["emirats arabes unis", "emirats", "united arab emirates", "uae"]],
  ["ec", null, ["equateur", "ecuador"]],
  ["er", null, ["erythree", "eritrea"]],
  ["es", "photo-1583422409516-2895a77efded", ["espagne", "spain"]],
  ["ee", null, ["estonie", "estonia"]],
  ["sz", null, ["eswatini", "swaziland"]],
  ["us", "photo-1496442226666-8d4d0e62e6e9", ["etats unis", "united states", "usa", "u s a"]],
  ["et", null, ["ethiopie", "ethiopia"]],
  ["fj", null, ["fidji", "fiji"]],
  ["fi", null, ["finlande", "finland"]],
  // Campagne, village, vignes : aucune ville. La tour Eiffel reste la photo de Paris.
  ["fr", "photo-france-campagne", ["france"]],
  ["ga", null, ["gabon"]],
  ["gm", null, ["gambie", "gambia"]],
  ["ge", null, ["georgie", "georgia"]],
  ["gh", null, ["ghana"]],
  ["gr", "photo-1533105079780-92b9be482077", ["grece", "greece"]],
  ["gd", null, ["grenada"]],
  ["gt", null, ["guatemala"]],
  ["gn", null, ["guinee", "guinea"]],
  ["gw", null, ["guinee bissau"]],
  ["gq", null, ["guinee equatoriale"]],
  ["gy", null, ["guyana"]],
  ["ht", null, ["haiti"]],
  ["hn", null, ["honduras"]],
  ["hu", "photo-1551867633-194f125bddfa", ["hongrie", "hungary"]],
  ["in", "photo-1524492412937-b28074a5d7da", ["inde", "india"]],
  ["id", "photo-1537996194471-e657df975ab4", ["indonesie", "indonesia"]],
  ["iq", null, ["irak", "iraq"]],
  ["ir", null, ["iran"]],
  ["ie", "photo-1590089415225-401ed6f9db8e", ["irlande", "ireland"]],
  ["is", "photo-1476610182048-b716b8518aae", ["islande", "iceland"]],
  ["il", "photo-1528791075103-b149f525eb22", ["israel"]],
  ["it", "photo-1552832230-c0197dd311b5", ["italie", "italy"]],
  ["jm", null, ["jamaique", "jamaica"]],
  ["jp", "photo-1540959733332-eab4deabeeaf", ["japon", "japan"]],
  ["jo", "photo-1548786811-dd6e453ccca7", ["jordanie", "jordan"]],
  ["kz", null, ["kazakhstan"]],
  ["ke", "photo-1523805009345-7448845a9e53", ["kenya"]],
  ["kg", null, ["kirghizistan", "kyrgyzstan"]],
  ["ki", null, ["kiribati"]],
  ["kw", null, ["koweit", "kuwait"]],
  ["la", null, ["laos"]],
  ["ls", null, ["lesotho"]],
  ["lv", null, ["lettonie", "latvia"]],
  ["lb", null, ["liban", "lebanon"]],
  ["lr", null, ["liberia"]],
  ["ly", null, ["libye", "libya"]],
  ["li", null, ["liechtenstein"]],
  ["lt", null, ["lituanie", "lithuania"]],
  ["lu", null, ["luxembourg"]],
  ["mk", null, ["macedoine du nord", "macedoine", "north macedonia"]],
  ["mg", null, ["madagascar"]],
  ["my", "photo-1596422846543-75c6fc197f07", ["malaisie", "malaysia"]],
  ["mw", null, ["malawi"]],
  ["mv", "photo-1514282401047-d79a71a590e8", ["maldives"]],
  ["ml", null, ["mali"]],
  ["mt", null, ["malte", "malta"]],
  ["ma", "photo-1489749798305-4fea3ae63d43", ["maroc", "morocco"]],
  ["mh", null, ["marshall", "iles marshall"]],
  ["mu", null, ["maurice", "mauritius"]],
  ["mr", null, ["mauritanie", "mauritania"]],
  ["mx", "photo-1518638150340-f706e86654de", ["mexique", "mexico"]],
  ["fm", null, ["micronesie", "micronesia"]],
  ["md", null, ["moldavie", "moldova"]],
  ["mc", null, ["monaco"]],
  ["mn", null, ["mongolie", "mongolia"]],
  ["me", null, ["montenegro"]],
  ["mz", null, ["mozambique"]],
  ["na", null, ["namibie", "namibia"]],
  ["nr", null, ["nauru"]],
  ["np", "photo-1544735716-392fe2489ffa", ["nepal"]],
  ["ni", null, ["nicaragua"]],
  ["ne", null, ["niger"]],
  ["ng", null, ["nigeria"]],
  ["no", null, ["norvege", "norway"]],
  ["nz", "photo-1507699622108-4be3abd695ad", ["nouvelle zelande", "new zealand"]],
  ["om", null, ["oman"]],
  ["ug", null, ["ouganda", "uganda"]],
  ["uz", null, ["ouzbekistan", "uzbekistan"]],
  ["pk", null, ["pakistan"]],
  ["pw", null, ["palaos", "palau"]],
  ["pa", "photo-1675090696282-b97a00d22f07", ["panama"]],
  ["pg", null, ["papouasie nouvelle guinee"]],
  ["py", null, ["paraguay"]],
  ["nl", "photo-1534351590666-13e3e96b5017", ["pays bas", "netherlands", "hollande"]],
  ["pe", "photo-1526392060635-9d6019884377", ["perou", "peru"]],
  ["ph", null, ["philippines"]],
  ["pl", null, ["pologne", "poland"]],
  ["pt", "photo-1585208798174-6cedd86e019a", ["portugal"]],
  ["qa", null, ["qatar"]],
  ["ro", null, ["roumanie", "romania"]],
  ["gb", "photo-1513635269975-59663e0ac1ad", ["royaume uni", "united kingdom", "uk", "angleterre", "england"]],
  ["ru", "photo-1513326738677-b964603b136d", ["russie", "russia"]],
  ["rw", null, ["rwanda"]],
  ["kn", null, ["saint kitts", "saint christophe"]],
  ["sm", null, ["saint marin", "san marino"]],
  ["vc", null, ["saint vincent"]],
  ["lc", null, ["sainte lucie", "saint lucia"]],
  ["sb", null, ["iles salomon", "solomon islands"]],
  ["sv", null, ["salvador", "el salvador"]],
  ["ws", null, ["samoa"]],
  ["st", null, ["sao tome"]],
  ["sn", null, ["senegal"]],
  ["rs", null, ["serbie", "serbia"]],
  ["sc", null, ["seychelles"]],
  ["sl", null, ["sierra leone"]],
  ["sg", "photo-1525625293386-3f8f99389edd", ["singapour", "singapore"]],
  ["sk", null, ["slovaquie", "slovakia"]],
  ["si", null, ["slovenie", "slovenia"]],
  ["so", null, ["somalie", "somalia"]],
  ["sd", null, ["soudan", "sudan"]],
  ["ss", null, ["soudan du sud"]],
  ["lk", null, ["sri lanka"]],
  ["se", null, ["suede", "sweden"]],
  ["ch", "photo-1666434307886-92f240066e18", ["suisse", "switzerland"]],
  ["sr", null, ["suriname"]],
  ["sy", null, ["syrie", "syria"]],
  ["tj", null, ["tadjikistan", "tajikistan"]],
  ["tw", null, ["taiwan"]],
  ["tz", "photo-1516426122078-c23e76319801", ["tanzanie", "tanzania"]],
  ["td", null, ["tchad", "chad"]],
  ["cz", "photo-1541849546-216549ae216d", ["republique tcheque", "tchequie", "czechia", "czech republic"]],
  ["th", "photo-1552465011-b4e21bf6e79a", ["thailande", "thailand"]],
  ["tl", null, ["timor oriental", "timor leste"]],
  ["tg", null, ["togo"]],
  ["to", null, ["tonga"]],
  ["tt", null, ["trinite et tobago", "trinite"]],
  ["tn", null, ["tunisie", "tunisia"]],
  ["tm", null, ["turkmenistan"]],
  ["tr", "photo-1524231757912-21f4fe3a7200", ["turquie", "turkey"]],
  ["tv", null, ["tuvalu"]],
  ["ua", null, ["ukraine"]],
  ["uy", null, ["uruguay"]],
  ["vu", null, ["vanuatu"]],
  ["va", null, ["vatican"]],
  ["ve", null, ["venezuela"]],
  ["vn", "photo-1559592413-7cec4d0cae2b", ["vietnam"]],
  ["ye", null, ["yemen"]],
  ["zm", null, ["zambie", "zambia"]],
  ["zw", null, ["zimbabwe"]],
  ["do", null, ["republique dominicaine", "dominican republic"]],
  ["pr", null, ["porto rico", "puerto rico"]],
  ["pf", null, ["polynesie francaise", "french polynesia"]],
];

/** Ville, station ou région : photo propre, sinon une image générée de ce lieu. */
const CITIES: Array<[name: string, country: string, photo?: string]> = [
  ["avoriaz", "fr", "photo-1674043613875-eabfa5a45425"],
  ["morzine", "fr", "photo-1674043613875-eabfa5a45425"],
  ["chatel", "fr", "photo-1674043613875-eabfa5a45425"],
  ["les gets", "fr", "photo-1674043613875-eabfa5a45425"],
  ["portes du soleil", "fr", "photo-1674043613875-eabfa5a45425"],
  ["chamonix", "fr"],
  ["courchevel", "fr"],
  ["megeve", "fr"],
  ["meribel", "fr"],
  ["val thorens", "fr"],
  ["tignes", "fr"],
  ["val d isere", "fr"],
  ["alpe d huez", "fr"],
  ["serre chevalier", "fr"],
  ["les arcs", "fr"],
  ["la plagne", "fr"],
  ["annecy", "fr"],
  ["lyon", "fr"],
  ["marseille", "fr"],
  ["nice", "fr"],
  ["cannes", "fr"],
  ["menton", "fr"],
  ["eze", "fr"],
  ["grasse", "fr"],
  ["cassis", "fr"],
  ["gordes", "fr"],
  ["saint remy de provence", "fr"],
  ["antibes", "fr", "photo-antibes-garoupe"],
  ["cap d antibes", "fr", "photo-antibes-garoupe"],
  ["bordeaux", "fr"],
  ["montpellier", "fr"],
  ["lille", "fr"],
  ["nantes", "fr"],
  ["rennes", "fr"],
  ["reims", "fr"],
  ["dijon", "fr"],
  ["beaune", "fr"],
  ["grenoble", "fr"],
  ["chambery", "fr"],
  ["aix en provence", "fr"],
  ["avignon", "fr"],
  ["arles", "fr"],
  ["nimes", "fr"],
  ["tours", "fr"],
  ["angers", "fr"],
  ["orleans", "fr"],
  ["rouen", "fr"],
  ["caen", "fr"],
  ["deauville", "fr"],
  ["trouville", "fr"],
  ["trouville sur mer", "fr"],
  ["cabourg", "fr"],
  ["honfleur", "fr"],
  ["etretat", "fr"],
  ["bayeux", "fr"],
  ["le havre", "fr"],
  ["cherbourg", "fr"],
  ["mont saint michel", "fr"],
  ["giverny", "fr"],
  ["le touquet", "fr"],
  ["la baule", "fr"],
  ["ile de re", "fr"],
  ["evian", "fr"],
  ["evian les bains", "fr"],
  ["saint malo", "fr"],
  ["dinard", "fr"],
  ["vannes", "fr"],
  ["quimper", "fr"],
  ["brest", "fr"],
  ["la rochelle", "fr"],
  ["arcachon", "fr"],
  ["bayonne", "fr"],
  ["saint jean de luz", "fr"],
  ["strasbourg", "fr"],
  ["colmar", "fr"],
  ["metz", "fr"],
  ["nancy", "fr"],
  ["toulouse", "fr"],
  ["albi", "fr"],
  ["carcassonne", "fr"],
  ["perpignan", "fr"],
  ["sete", "fr"],
  ["beziers", "fr"],
  ["collioure", "fr"],
  ["sarlat", "fr"],
  ["lourdes", "fr"],
  ["biarritz", "fr"],
  ["saint tropez", "fr"],
  ["ajaccio", "fr"],
  ["calvi", "fr"],
  ["bastia", "fr"],
  ["bonifacio", "fr"],
  ["porto vecchio", "fr"],
  ["provence", "fr"],
  ["cote d azur", "fr"],
  ["normandie", "fr"],
  ["bretagne", "fr"],
  ["corse", "fr"],
  ["alsace", "fr"],
  ["haute savoie", "fr"],
  ["paris", "fr", "photo-1502602898657-3e91760cbb34"],
  ["londres", "gb", "photo-1513635269975-59663e0ac1ad"],
  ["london", "gb", "photo-1513635269975-59663e0ac1ad"],
  ["lhr", "gb", "photo-1513635269975-59663e0ac1ad"],
  ["lgw", "gb", "photo-1513635269975-59663e0ac1ad"],
  ["edimbourg", "gb"],
  ["edinburgh", "gb"],
  ["ecosse", "gb"],
  ["scotland", "gb"],
  ["manchester", "gb"],
  ["liverpool", "gb"],
  ["oxford", "gb"],
  ["cambridge", "gb"],
  ["bath", "gb"],
  ["york", "gb"],
  ["glasgow", "gb"],
  ["windsor", "gb"],
  ["dublin", "ie"],
  ["galway", "ie"],
  ["cork", "ie"],
  ["killarney", "ie"],
  ["amsterdam", "nl", "photo-1534351590666-13e3e96b5017"],
  ["rotterdam", "nl"],
  ["la haye", "nl"],
  ["the hague", "nl"],
  ["utrecht", "nl"],
  ["maastricht", "nl"],
  ["bruxelles", "be"],
  ["brussels", "be"],
  ["bruges", "be"],
  ["anvers", "be"],
  ["antwerp", "be"],
  ["gand", "be"],
  ["ghent", "be"],
  ["liege", "be"],
  ["dinant", "be"],
  ["berlin", "de"],
  ["munich", "de"],
  ["hambourg", "de"],
  ["hamburg", "de"],
  ["francfort", "de"],
  ["frankfurt", "de"],
  ["cologne", "de"],
  ["koln", "de"],
  ["dusseldorf", "de"],
  ["dresde", "de"],
  ["dresden", "de"],
  ["heidelberg", "de"],
  ["stuttgart", "de"],
  ["leipzig", "de"],
  ["nuremberg", "de"],
  ["hanovre", "de"],
  ["baviere", "de"],
  ["vienne", "at", "photo-1516550893923-42d28e5677af"],
  ["vienna", "at", "photo-1516550893923-42d28e5677af"],
  ["salzbourg", "at"],
  ["salzburg", "at"],
  ["innsbruck", "at"],
  ["hallstatt", "at"],
  ["graz", "at"],
  ["zurich", "ch"],
  ["geneve", "ch"],
  ["geneva", "ch"],
  ["gva", "ch"],
  ["berne", "ch"],
  ["lucerne", "ch"],
  ["bale", "ch"],
  ["basel", "ch"],
  ["lausanne", "ch"],
  ["montreux", "ch"],
  ["interlaken", "ch"],
  ["gstaad", "ch"],
  ["grindelwald", "ch"],
  ["saint moritz", "ch"],
  ["st moritz", "ch"],
  ["verbier", "ch"],
  ["davos", "ch"],
  ["zermatt", "ch", "photo-1666434307886-92f240066e18"],
  ["crans montana", "ch"],
  ["crans", "ch"],
  ["villars", "ch"],
  ["villars sur ollon", "ch"],
  ["saas fee", "ch"],
  ["wengen", "ch"],
  ["murren", "ch"],
  ["muerren", "ch"],
  ["adelboden", "ch"],
  ["lenzerheide", "ch"],
  ["arosa", "ch"],
  ["klosters", "ch"],
  ["engelberg", "ch"],
  ["andermatt", "ch"],
  ["laax", "ch"],
  ["flims", "ch"],
  ["pontresina", "ch"],
  ["leukerbad", "ch"],
  ["nendaz", "ch"],
  ["leysin", "ch"],
  ["champery", "ch"],
  ["morgins", "ch"],
  ["les diablerets", "ch"],
  ["diablerets", "ch"],
  ["grimentz", "ch"],
  ["zinal", "ch"],
  ["ovronnaz", "ch"],
  ["anzere", "ch"],
  ["lugano", "ch", "photo-1756755510958-9f02ec73445c"],
  ["tessin", "ch"],
  ["ticino", "ch"],
  ["rome", "it", "photo-1552832230-c0197dd311b5"],
  ["roma", "it", "photo-1552832230-c0197dd311b5"],
  ["fco", "it", "photo-1552832230-c0197dd311b5"],
  ["venise", "it", "photo-1523906834658-6e24ef2386f9"],
  ["venice", "it", "photo-1523906834658-6e24ef2386f9"],
  ["venezia", "it", "photo-1523906834658-6e24ef2386f9"],
  ["florence", "it"],
  ["milan", "it"],
  ["milano", "it"],
  ["bologne", "it"],
  ["bologna", "it"],
  ["genes", "it"],
  ["genoa", "it"],
  ["palerme", "it"],
  ["palermo", "it"],
  ["sienne", "it"],
  ["siena", "it"],
  ["pise", "it"],
  ["pisa", "it"],
  ["sorrente", "it"],
  ["sorrento", "it"],
  ["taormina", "it"],
  ["taormine", "it"],
  ["portofino", "it"],
  ["ravello", "it"],
  ["matera", "it"],
  ["lecce", "it"],
  ["bari", "it"],
  ["catane", "it"],
  ["catania", "it"],
  ["cagliari", "it"],
  ["olbia", "it"],
  ["cortina", "it"],
  ["naples", "it"],
  ["napoli", "it"],
  ["turin", "it"],
  ["verone", "it"],
  ["positano", "it"],
  ["amalfi", "it"],
  ["capri", "it"],
  ["toscane", "it"],
  ["tuscany", "it"],
  ["sicile", "it"],
  ["sicily", "it"],
  ["sardaigne", "it"],
  ["cinque terre", "it"],
  ["lago di como", "it"],
  ["como", "it"],
  ["madrid", "es"],
  ["barcelone", "es", "photo-1583422409516-2895a77efded"],
  ["barcelona", "es", "photo-1583422409516-2895a77efded"],
  ["seville", "es"],
  ["bilbao", "es"],
  ["grenade", "es"],
  ["granada", "es"],
  ["malaga", "es"],
  ["valence", "es"],
  ["valencia", "es"],
  ["marbella", "es"],
  ["alicante", "es"],
  ["saint sebastien", "es"],
  ["san sebastian", "es"],
  ["cordoue", "es"],
  ["cordoba", "es"],
  ["salamanque", "es"],
  ["salamanca", "es"],
  ["tolede", "es"],
  ["toledo", "es"],
  ["cadix", "es"],
  ["cadiz", "es"],
  ["saint jacques de compostelle", "es"],
  ["santiago de compostela", "es"],
  ["tenerife", "es"],
  ["lanzarote", "es"],
  ["ibiza", "es"],
  ["palma", "es"],
  ["majorque", "es"],
  ["mallorca", "es"],
  ["andalousie", "es"],
  ["canaries", "es"],
  ["lisbonne", "pt", "photo-1585208798174-6cedd86e019a"],
  ["lisbon", "pt", "photo-1585208798174-6cedd86e019a"],
  ["porto", "pt"],
  ["lamego", "pt", "photo-lamego-remedios"],
  ["faro", "pt"],
  ["coimbra", "pt"],
  ["sintra", "pt"],
  ["cascais", "pt"],
  ["evora", "pt"],
  ["madere", "pt"],
  ["madeira", "pt"],
  ["funchal", "pt"],
  ["algarve", "pt"],
  ["athenes", "gr"],
  ["athens", "gr"],
  ["santorin", "gr", "photo-1533105079780-92b9be482077"],
  ["santorini", "gr", "photo-1533105079780-92b9be482077"],
  ["mykonos", "gr"],
  ["crete", "gr"],
  ["rhodes", "gr"],
  ["corfou", "gr"],
  ["corfu", "gr"],
  ["paros", "gr"],
  ["naxos", "gr"],
  ["thessalonique", "gr"],
  ["thessaloniki", "gr"],
  ["istanbul", "tr", "photo-1524231757912-21f4fe3a7200"],
  ["cappadoce", "tr"],
  ["cappadocia", "tr"],
  ["bodrum", "tr"],
  ["antalya", "tr"],
  ["prague", "cz", "photo-1541849546-216549ae216d"],
  ["budapest", "hu", "photo-1551867633-194f125bddfa"],
  ["varsovie", "pl"],
  ["warsaw", "pl"],
  ["cracovie", "pl"],
  ["krakow", "pl"],
  ["gdansk", "pl"],
  ["dubrovnik", "hr", "photo-1555990793-da11153b2473"],
  ["split", "hr"],
  ["zagreb", "hr"],
  ["hvar", "hr"],
  ["ljubljana", "si"],
  ["bratislava", "sk"],
  ["kotor", "me"],
  ["reykjavik", "is"],
  ["oslo", "no"],
  ["bergen", "no"],
  ["stockholm", "se"],
  ["copenhague", "dk"],
  ["copenhagen", "dk"],
  ["helsinki", "fi"],
  ["tallinn", "ee"],
  ["riga", "lv"],
  ["vilnius", "lt"],
  ["bucarest", "ro"],
  ["bucharest", "ro"],
  ["sofia", "bg"],
  ["belgrade", "rs"],
  ["moscou", "ru", "photo-1513326738677-b964603b136d"],
  ["moscow", "ru", "photo-1513326738677-b964603b136d"],
  ["saint petersbourg", "ru"],
  ["kiev", "ua"],
  ["kyiv", "ua"],
  ["marrakech", "ma", "photo-1677837488142-a85ffbffe408"],
  ["menara", "ma", "photo-1677837488142-a85ffbffe408"],
  ["rak", "ma", "photo-1677837488142-a85ffbffe408"],
  ["casablanca", "ma"],
  ["fes", "ma"],
  ["tanger", "ma"],
  ["essaouira", "ma"],
  ["agadir", "ma"],
  ["rabat", "ma"],
  ["tunis", "tn"],
  ["djerba", "tn"],
  ["le caire", "eg", "photo-1539768942893-daf53e448371"],
  ["caire", "eg", "photo-1539768942893-daf53e448371"],
  ["cairo", "eg", "photo-1539768942893-daf53e448371"],
  ["louxor", "eg"],
  ["luxor", "eg"],
  ["hurghada", "eg"],
  ["soma bay", "eg"],
  ["el gouna", "eg"],
  ["sharm el sheikh", "eg"],
  ["marsa alam", "eg"],
  ["le cap", "za"],
  ["cape town", "za"],
  ["johannesburg", "za"],
  ["nairobi", "ke"],
  ["mombasa", "ke"],
  ["zanzibar", "tz"],
  ["serengeti", "tz", "photo-1516426122078-c23e76319801"],
  ["masai mara", "ke"],
  ["dakar", "sn"],
  ["accra", "gh"],
  ["lagos", "ng"],
  ["tel aviv", "il", "photo-1528791075103-b149f525eb22"],
  ["tlv", "il", "photo-1528791075103-b149f525eb22"],
  ["jerusalem", "il"],
  ["dubai", "ae", "photo-1512453979798-5ea266f8880c"],
  ["dxb", "ae", "photo-1512453979798-5ea266f8880c"],
  ["abu dhabi", "ae"],
  ["doha", "qa"],
  ["petra", "jo", "photo-1548786811-dd6e453ccca7"],
  ["amman", "jo"],
  ["beyrouth", "lb"],
  ["beirut", "lb"],
  ["tokyo", "jp", "photo-1540959733332-eab4deabeeaf"],
  ["nrt", "jp", "photo-1540959733332-eab4deabeeaf"],
  ["hnd", "jp", "photo-1540959733332-eab4deabeeaf"],
  ["kyoto", "jp", "photo-1493976040374-85c8e12f0c0e"],
  ["osaka", "jp"],
  ["hiroshima", "jp"],
  ["seoul", "kr"],
  ["busan", "kr"],
  ["pekin", "cn"],
  ["beijing", "cn"],
  ["shanghai", "cn"],
  ["qingdao", "cn"],
  ["tsingtao", "cn"],
  ["chengdu", "cn"],
  ["xian", "cn"],
  ["hangzhou", "cn"],
  ["guangzhou", "cn"],
  ["shenzhen", "cn"],
  ["hong kong", "cn", "photo-1536599018102-9f803c140fc1"],
  ["hongkong", "cn", "photo-1536599018102-9f803c140fc1"],
  ["macao", "cn"],
  ["macau", "cn"],
  ["bangkok", "th"],
  ["phuket", "th"],
  ["chiang mai", "th"],
  ["hanoi", "vn"],
  ["ho chi minh", "vn"],
  ["saigon", "vn"],
  ["hoi an", "vn"],
  ["halong", "vn"],
  ["siem reap", "kh"],
  ["angkor", "kh"],
  ["singapour", "sg", "photo-1525625293386-3f8f99389edd"],
  ["singapore", "sg", "photo-1525625293386-3f8f99389edd"],
  ["kuala lumpur", "my", "photo-1596422846543-75c6fc197f07"],
  ["penang", "my"],
  ["jakarta", "id"],
  ["bali", "id", "photo-1537996194471-e657df975ab4"],
  ["ubud", "id"],
  ["lombok", "id"],
  ["manille", "ph"],
  ["manila", "ph"],
  ["cebu", "ph"],
  ["palawan", "ph"],
  ["delhi", "in"],
  ["new delhi", "in"],
  ["mumbai", "in"],
  ["bombay", "in"],
  ["jaipur", "in"],
  ["agra", "in", "photo-1524492412937-b28074a5d7da"],
  ["goa", "in"],
  ["varanasi", "in"],
  ["kerala", "in"],
  ["udaipur", "in"],
  ["colombo", "lk"],
  ["kathmandu", "np"],
  ["katmandou", "np"],
  ["male", "mv", "photo-1514282401047-d79a71a590e8"],
  ["sydney", "au", "photo-1506973035872-a4ec16b8e8d9"],
  ["melbourne", "au"],
  ["cairns", "au"],
  ["auckland", "nz"],
  ["queenstown", "nz"],
  ["wellington", "nz"],
  ["papeete", "pf"],
  ["tahiti", "pf"],
  ["bora bora", "pf"],
  ["moorea", "pf"],
  ["new york", "us", "photo-1496442226666-8d4d0e62e6e9"],
  ["manhattan", "us", "photo-1496442226666-8d4d0e62e6e9"],
  ["los angeles", "us"],
  ["san francisco", "us"],
  ["las vegas", "us"],
  ["miami", "us", "photo-1533106497176-45ae19e68ba2"],
  ["miami beach", "us", "photo-1533106497176-45ae19e68ba2"],
  ["south beach", "us", "photo-1533106497176-45ae19e68ba2"],
  ["chicago", "us"],
  ["boston", "us"],
  ["washington", "us"],
  ["orlando", "us"],
  ["hawaii", "us"],
  ["honolulu", "us"],
  ["seattle", "us"],
  ["toronto", "ca"],
  ["vancouver", "ca"],
  ["montreal", "ca"],
  ["quebec", "ca"],
  ["calgary", "ca"],
  ["banff", "ca", "photo-1503614472-8c93d56e92ce"],
  ["cancun", "mx"],
  ["playa del carmen", "mx"],
  ["tulum", "mx"],
  ["cabo", "mx"],
  ["la havane", "cu", "photo-1500759285222-a95626b934cb"],
  ["havane", "cu", "photo-1500759285222-a95626b934cb"],
  ["havana", "cu", "photo-1500759285222-a95626b934cb"],
  ["punta cana", "do"],
  ["santo domingo", "do"],
  ["san juan", "pr"],
  ["panama city", "pa", "photo-1675090696282-b97a00d22f07"],
  ["casco", "pa", "photo-1675090696282-b97a00d22f07"],
  ["casco viejo", "pa", "photo-1675090696282-b97a00d22f07"],
  ["pty", "pa", "photo-1675090696282-b97a00d22f07"],
  ["tocumen", "pa", "photo-1675090696282-b97a00d22f07"],
  ["bocas", "pa"],
  ["san jose", "cr"],
  ["lima", "pe"],
  ["cusco", "pe"],
  ["cuzco", "pe"],
  ["machu picchu", "pe", "photo-1526392060635-9d6019884377"],
  ["rio", "br", "photo-1483729558449-99ef09a8c325"],
  ["rio de janeiro", "br", "photo-1483729558449-99ef09a8c325"],
  ["sao paulo", "br"],
  ["salvador", "br"],
  ["iguazu", "br"],
  ["buenos aires", "ar", "photo-1589909202802-8f4aadce1849"],
  ["bariloche", "ar"],
  ["santiago", "cl"],
  ["atacama", "cl"],
  ["bogota", "co"],
  ["cartagena", "co"],
  ["medellin", "co"],
  ["quito", "ec"],
  ["galapagos", "ec"],
  ["la paz", "bo"],
  ["uyuni", "bo"],
  ["montevideo", "uy"],
];

/**
 * Résidence ou hameau sans photo : la ville du catalogue la plus proche.
 * Aghouatim et Tahannaout sont dans l’Al Haouz, pas une image au hasard.
 */
const NEARBY: Array<[name: string, city: string]> = [
  ["aghouatim", "marrakech"],
  ["tahannaout", "marrakech"],
  ["tahanaout", "marrakech"],
  ["al haouz", "marrakech"],
  ["haouz", "marrakech"],
  ["ourika", "marrakech"],
  ["asni", "marrakech"],
  ["tamesloht", "marrakech"],
  ["agadir tassaout", "marrakech"],
];

const countryPhoto = new Map<string, string | null>();
const countryAlias = new Map<string, string>();
const cities = new Map<string, CityCover>();
const nearbyCity = new Map<string, string>();

for (const [code, photo, names] of COUNTRIES) {
  countryPhoto.set(code, photo);
  for (const name of names) countryAlias.set(name, code);
}

for (const [name, country, photo] of CITIES) {
  cities.set(name, { country, photo: photo ?? null });
}

for (const [name, city] of NEARBY) {
  if (cities.has(city)) nearbyCity.set(name, city);
}

/** Identifiant stable d’une image générée pour une ville sans photo propre. */
export function cityGeneratedCoverId(key: string) {
  const slug = key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) return null;
  const id = `photo-city-${slug}`;
  return /^photo-[A-Za-z0-9_-]{6,80}$/.test(id) ? id : null;
}

/** Pays sans carte postale : même génération que la ville, identifiant `photo-country-sc`. */
export function generatedCountryCoverId(code: string) {
  const safe = code.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!safe) return null;
  const id = `photo-country-${safe}`;
  return /^photo-[A-Za-z0-9_-]{6,80}$/.test(id) ? id : null;
}

function titlePlace(key: string) {
  return key
    .split(" ")
    .map((word) => (word.length <= 2 ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

const countryLabel = new Map<string, string>();
for (const [code, , names] of COUNTRIES) {
  countryLabel.set(code, titlePlace(names[0] || code));
}

const generatedSpec = new Map<string, { place: string; country: string }>();
for (const [key, city] of cities) {
  if (city.photo) continue;
  const id = cityGeneratedCoverId(key);
  if (!id || generatedSpec.has(id)) continue;
  generatedSpec.set(id, {
    place: titlePlace(key),
    country: countryLabel.get(city.country) || city.country.toUpperCase(),
  });
}

const generatedCountrySpec = new Map<string, { place: string; country: string }>();
for (const [code, photo] of countryPhoto) {
  if (photo) continue;
  const id = generatedCountryCoverId(code);
  if (!id) continue;
  generatedCountrySpec.set(id, { place: countryLabel.get(code) || code.toUpperCase(), country: "" });
}

export function countryCoverLabel(code: string) {
  return countryLabel.get(code) || "";
}

/** Photo partagée par un pays et une ville : la Tour Eiffel est Paris, pas la France. */
const cityPhotoOwners = new Map<string, string[]>();
for (const [name, city] of cities) {
  if (!city.photo) continue;
  const owners = cityPhotoOwners.get(city.photo) || [];
  owners.push(name);
  cityPhotoOwners.set(city.photo, owners);
}

const countryLandmarkPhotos = new Set<string>();
for (const photo of countryPhoto.values()) {
  if (photo && cityPhotoOwners.has(photo)) countryLandmarkPhotos.add(photo);
}

const knownCatalogPhotos = new Set<string>([...generatedSpec.keys(), ...generatedCountrySpec.keys()]);
for (const photo of countryPhoto.values()) if (photo) knownCatalogPhotos.add(photo);
for (const city of cities.values()) if (city.photo) knownCatalogPhotos.add(city.photo);

/** Vrai quand la photo du pays est aussi celle d’une ville du catalogue. */
export function countryPhotoDepictsCity(photo: string) {
  return countryLandmarkPhotos.has(photo);
}

/**
 * Une photo de pays qui montre une ville ne sert que pour ce pays ou cette ville.
 * Montpellier + France n’hérite pas de la Tour Eiffel.
 */
export function countryLandmarkPhotoAllowed(photo: string, placeKeys: string[]) {
  if (!photo || !countryLandmarkPhotos.has(photo)) return true;
  const owners = cityPhotoOwners.get(photo) || [];
  if (placeKeys.some((key) => owners.includes(key))) return true;
  const other = placeKeys.filter((key) => {
    if (!key || owners.includes(key)) return false;
    if (countryAlias.has(key) && !cities.has(key)) return false;
    return true;
  });
  return other.length === 0;
}

/** Photo du catalogue : fichier, image générée, ou photo de pays. */
export function isKnownCatalogPhoto(photoId: string) {
  return knownCatalogPhotos.has(photoId);
}

const BLOCKED_PLACE = /\b(inconnue?s?|unknown|xyzzy|zzz|sejour|voyage|week end|weekend)\b/;

/**
 * Un nom peut recevoir une image générée.
 * Un pays qui a déjà une carte postale, un nombre (« 40 ans ») ou un mot vide non.
 * Un pays sans photo (Seychelles) peut en recevoir une.
 */
export function generatedPlaceAllowed(key: string) {
  if (!key || key.length < 3 || /\d/.test(key)) return false;
  if (BLOCKED_PLACE.test(key)) return false;
  if (isCountryName(key)) {
    const code = countryCodeForPlace(key);
    return Boolean(code && !countryCoverPhoto(code));
  }
  return true;
}

/**
 * Lieu d’une image générée.
 * Ville du catalogue sans photo, ou lieu hors catalogue (`photo-city-valmorel`).
 */
export function generatedCityCoverSpec(photoId: string) {
  const known = generatedSpec.get(photoId) || generatedCountrySpec.get(photoId);
  if (known) return known;
  if (!photoId.startsWith("photo-city-")) return null;
  if (!/^photo-[A-Za-z0-9_-]{6,80}$/.test(photoId)) return null;
  const key = photoId.slice("photo-city-".length).replace(/-/g, " ").trim();
  if (!generatedPlaceAllowed(key)) return null;
  const city = cities.get(key);
  if (city?.photo) return null;
  return {
    place: titlePlace(key),
    country: city ? countryLabel.get(city.country) || "" : "",
  };
}

/** Villes du catalogue sans photo propre : une image à générer par identifiant. */
export function generatedCityCoverJobs() {
  return [...generatedSpec.entries()]
    .map(([id, spec]) => ({ id, place: spec.place, country: spec.country }))
    .sort((a, b) => a.place.localeCompare(b.place, "fr"));
}

export function catalogCitiesWithoutPhoto() {
  return [...cities.entries()].filter(([, city]) => !city.photo).map(([key]) => key);
}

function photoForCityKey(key: string, seen = new Set<string>()): string | null {
  if (seen.has(key)) return null;
  seen.add(key);
  const city = cities.get(key);
  if (city?.photo) return city.photo;
  if (city) return cityGeneratedCoverId(key);
  const parent = nearbyCity.get(key);
  if (!parent) return null;
  return photoForCityKey(parent, seen);
}

export const COUNTRY_CODES = [...countryPhoto.keys()];

export function countriesWithPhoto() {
  return [...countryPhoto.values()].filter((photo): photo is string => Boolean(photo)).length;
}

/** Une entrée par photo Unsplash, libellé du premier lieu qui l’utilise. */
export function catalogRetouchJobs() {
  const jobs = new Map<string, string>();
  for (const [, photo, names] of COUNTRIES) {
    if (photo && !jobs.has(photo)) jobs.set(photo, names[0] ?? photo);
  }
  for (const [name, , photo] of CITIES) {
    if (photo && !jobs.has(photo)) jobs.set(photo, name);
  }
  return [...jobs.entries()].map(([id, label]) => ({ id, label }));
}

/** Ville d’abord (photo propre ou image générée), sinon la ville proche, sinon le pays nommé tel quel. */
export function lookupCoverPhoto(key: string) {
  const fromCity = photoForCityKey(key);
  if (fromCity) return fromCity;
  const code = countryAlias.get(key);
  if (!code) return null;
  return countryPhoto.get(code) ?? null;
}

export type CoverSearchHit = { key: string; photo: string; rank: number };

let searchHits: CoverSearchHit[] | null = null;

/** Lieux cités dans un libellé : ville photographiée, puis ville proche, puis pays. */
export function coverSearchHits(): CoverSearchHit[] {
  if (searchHits) return searchHits;
  const rows: CoverSearchHit[] = [];
  const push = (key: string, photo: string | null, rank: number) => {
    if (photo) rows.push({ key, photo, rank });
  };
  for (const [key, city] of cities) {
    push(key, city.photo ?? cityGeneratedCoverId(key), 3);
  }
  for (const [key, parent] of nearbyCity) {
    const city = cities.get(parent);
    if (!city) continue;
    push(key, city.photo ?? cityGeneratedCoverId(parent), 3);
  }
  for (const [key, code] of countryAlias) {
    push(key, countryPhoto.get(code) ?? null, 1);
  }
  rows.sort((a, b) => b.key.length - a.key.length || b.rank - a.rank);
  searchHits = rows;
  return rows;
}

/** Photo propre de la ville. Le repli pays n’est pas une photo de cette ville. */
export function cityOwnCoverPhoto(key: string) {
  return cities.get(key)?.photo ?? null;
}

/** Photo de cette ville : fichier du catalogue, image générée, ou celle de la ville proche. */
export function cityCoverPhoto(key: string) {
  return photoForCityKey(key);
}

export function countryCodeForPlace(key: string) {
  const city = cities.get(key);
  if (city) return city.country;
  const parent = nearbyCity.get(key);
  if (parent) return cities.get(parent)?.country || null;
  return countryAlias.get(key) || null;
}

/** Nom de pays du catalogue. Une ville homonyme (Tel Aviv, Singapour) reste une ville. */
export function isCountryName(key: string) {
  if (!key || cities.has(key) || nearbyCity.has(key)) return false;
  return countryAlias.has(key);
}

/** Ville du catalogue, pas un pays ni un hameau proche. */
export function isCatalogCity(key: string) {
  return Boolean(key) && cities.has(key);
}

/** Ville, quartier, région ou pays du catalogue. « South Beach » est un quartier, pas un hôtel. */
export function isCatalogPlace(key: string) {
  if (!key) return false;
  if (cities.has(key) || nearbyCity.has(key)) return true;
  return isCountryName(key);
}

export function countryCoverPhoto(code: string) {
  return countryPhoto.get(code) ?? null;
}
