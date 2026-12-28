/**
 * 월령별 이유식 재료 표.
 * - from: 자료(육아서 346~347쪽)에 적힌 시작 월령. 자료 안에서 쪽마다 다르게 적힌 재료는 늦은 쪽을 쓰고 note 에 이유를 적는다.
 * - bookAllergy: 자료가 "알레르기가 있으면"으로 따로 적은 시기. 앱은 이 시기가 지나도 저절로 허용하지 않는다 (의사 확인이 먼저).
 * - 안전 규칙(꿀·통견과·생우유 등)은 자료보다 우선한다. 근거: 질병관리청 국가건강정보포털, CDC, 미국소아과학회(AAP)
 */
export const ALLERGENS = {
  egg: "달걀", milk: "우유·유제품", wheat: "밀", soy: "콩(대두)", peanut: "땅콩", treenut: "견과류·밤", fish: "생선",
  crustacean: "새우·게", shellfish: "조개·오징어", buckwheat: "메밀", sesame: "참깨", fuzzy: "복숭아·살구", corn: "옥수수", kiwi: "키위", pork: "돼지고기",
} as const;
export type AllergenId = keyof typeof ALLERGENS;

export const BABY_GROUPS = ["곡류", "국수류", "채소류", "과일류", "육류", "생선류", "조개류", "해조류", "유제품·알류", "콩·견과류", "양념류", "기타"] as const;
export type BabyGroup = (typeof BABY_GROUPS)[number];

export type BabyFood = {
  id: string;
  name: string;
  group: BabyGroup;
  /** 시작 월령(만 개월) */
  from: number;
  page: number;
  bookAllergy?: string;
  /**
   * 들어 있는(제품에 따라 들어 있을 수 있는) 알레르기 유발 재료. 장류의 밀, 김치의 새우젓처럼 숨은 것까지 넓게 적는다:
   * 여기 빠지면 알레르기가 있는 아기에게 "돼요"로 보인다
   */
  allergens: AllergenId[];
  note?: string;
  /** 통째로 주면 목이 막힐 수 있는 것 */
  choke?: string;
  /** 시기가 돼도 되도록 먹이지 않는 것 (가공식품·간 센 것) */
  limit?: boolean;
  /** 자료의 숫자가 책 접힌 곳에 있어 확실하지 않다 */
  unsure?: string;
  /** 월령표가 아니라 자료의 다른 쪽(조리법 등)에서 온 것 */
  derived?: boolean;
  aliases: string[];
};

type Opt = Partial<Omit<BabyFood, "id" | "name" | "group" | "from" | "aliases" | "allergens">> & { a?: string; allergen?: AllergenId | AllergenId[] };
const NUTS = "통째로는 만 4세 전까지 주지 않아요. 곱게 갈거나 으깨서만";
const IODINE = "요오드가 많아요. 하루 한 끼만, 다른 해조류와 겹치지 않게";
const NITRATE = "질산염이 있는 채소라 만 6개월부터, 만든 날 바로 먹여요";
const SALTY = "짠맛에 길들기 쉬워요. 되도록 늦게, 아주 조금";
/** 책 접힌 곳이라 앞자리가 안 보이는 두 칸. 확인될 때까지 늦은 쪽으로 둔다 */
const FOLD_A = "책 접힌 곳이라 14개월인지 18개월인지 확실하지 않아 늦은 쪽으로 뒀어요";
const FOLD_B = "책 접힌 곳이라 15개월인지 25개월인지 확실하지 않아 늦은 쪽으로 뒀어요";

const f = (id: string, name: string, group: BabyGroup, from: number, o: Opt = {}): BabyFood => {
  const { a, allergen, ...rest } = o;
  return { id, name, group, from, page: from <= 10 ? 346 : 347, ...rest, allergens: allergen == null ? [] : Array.isArray(allergen) ? allergen : [allergen], aliases: a ? a.split(",") : [] };
};

export const BABY_FOODS: BabyFood[] = [
  // ── 생후 4개월부터
  f("rice", "쌀", "곡류", 4, { a: "불린쌀,백미,쌀가루,흰쌀,햅쌀,멥쌀,쌀뜨물" }),
  f("glutinous_rice", "찹쌀", "곡류", 4, { a: "불린찹쌀,찹쌀가루" }),
  f("potato", "감자", "채소류", 4, { a: "알감자,햇감자" }),
  f("cucumber", "오이", "채소류", 4),
  f("sweet_potato", "고구마", "채소류", 4, { a: "호박고구마,밤고구마,꿀고구마" }),
  f("zucchini", "애호박", "채소류", 4, { a: "주키니" }),
  f("kabocha", "단호박", "채소류", 4, { a: "미니단호박,밤호박,땅콩호박,버터넛호박,버터넛스쿼시" }),
  // ── 5개월부터
  f("radish", "무", "채소류", 5, { a: "무우" }),
  f("broccoli", "브로콜리", "채소류", 5),
  f("cauliflower", "콜리플라워", "채소류", 5, { a: "컬리플라워" }),
  f("cabbage", "양배추", "채소류", 5),
  f("bok_choy", "청경채", "채소류", 5),
  f("apple", "사과", "과일류", 5, { a: "꿀사과,부사" }),
  f("banana", "바나나", "과일류", 5),
  f("pear", "배", "과일류", 5, { a: "신고배,꿀배,배즙,간배" }),
  f("plum", "자두", "과일류", 5),
  f("watermelon", "수박", "과일류", 5),
  f("peach", "복숭아", "과일류", 5, { a: "백도,황도,천도복숭아", allergen: "fuzzy", bookAllergy: "털 알레르기가 있으면 13개월부터", note: "345쪽은 '돌 전 금지 식품'으로도 적었어요. 다른 음식에 반응이 있었다면 의사와 먼저 상의해요. 처음엔 갈아서 한 숟가락, 괜찮으면 1/8개를 잘게" }),
  f("apricot", "살구", "과일류", 5, { allergen: "fuzzy", bookAllergy: "털 알레르기가 있으면 13개월부터" }),
  // ── 6개월부터
  f("sorghum", "수수", "곡류", 6),
  f("rice_noodle", "쌀국수", "국수류", 6, { a: "쌀국수면", note: "으깨서 먹여요" }),
  f("carrot", "당근", "채소류", 6, { note: NITRATE }),
  f("spinach", "시금치", "채소류", 6, { a: "섬초,포항초", note: NITRATE }),
  f("red_cabbage", "적양배추", "채소류", 6, { a: "적채" }),
  f("tatsoi", "비타민", "채소류", 6, { a: "비타민채,다채" }),
  f("lettuce", "양상추", "채소류", 6),
  f("beet", "비트", "채소류", 6, { note: NITRATE }),
  f("napa_cabbage", "배추", "채소류", 6, { a: "알배추,알배기배추,쌈배추,배춧잎", note: NITRATE }),
  f("shiitake", "표고버섯", "채소류", 6, { a: "표고,마른표고버섯,건표고" }),
  f("button_mushroom", "양송이버섯", "채소류", 6, { a: "양송이" }),
  f("enoki", "팽이버섯", "채소류", 6, { a: "팽이" }),
  f("king_oyster_mushroom", "새송이버섯", "채소류", 6, { a: "새송이" }),
  f("oyster_mushroom", "느타리버섯", "채소류", 6, { a: "느타리" }),
  f("beef", "쇠고기 안심", "육류", 6, { a: "쇠고기,소고기,한우,소안심,한우안심,쇠고기안심,소고기안심,간쇠고기,간소고기,다진쇠고기,다진소고기,소고기다짐육,한우다짐육,우둔살,소우둔,홍두깨살,설도", note: "기름기 없는 살코기로. 국물보다 고기 자체를 먹여야 철분이 채워져요" }),
  f("beef_broth", "쇠고기 국물", "육류", 6, { a: "소고기국물,쇠고기육수,소고기육수" }),
  f("chicken_breast", "닭 가슴살", "육류", 6, { a: "닭안심,닭가슴살" }),
  f("gim", "김", "해조류", 6, { a: "김가루,구운김,마른김,돌김,무염김", note: `간 안 된 김으로. ${IODINE}` }),
  f("kelp", "다시마", "해조류", 6, { a: "다시마우린물,다시마우린국물,다시마국물,다시마육수,다시마물,건다시마", note: `다시마는 해조류 중에서도 요오드가 특히 많아요. 짧게 우리고 건져요. ${IODINE}` }),
  f("green_pea", "완두콩", "콩·견과류", 6, { a: "완두", choke: "껍질을 벗겨 으깨서" }),
  f("kidney_bean", "강낭콩", "콩·견과류", 6, { choke: "껍질을 벗겨 으깨서" }),
  f("black_bean", "검은콩", "콩·견과류", 6, { a: "서리태,검정콩,흑태", allergen: "soy", choke: "껍질을 벗겨 으깨서" }),
  f("bam_bean", "밤콩", "콩·견과류", 6, { allergen: "soy", choke: "껍질을 벗겨 으깨서" }),
  f("chestnut", "밤", "콩·견과류", 6, { a: "깐밤,생밤", allergen: "treenut", bookAllergy: "알레르기가 있으면 25개월부터", choke: "삶아서 으깨서" }),
  // ── 7개월부터
  f("brown_rice", "현미", "곡류", 7, { a: "불린현미" }),
  f("millet", "차조·메조", "곡류", 7, { a: "차조,메조,조,좁쌀,불린메조" }),
  f("barley", "보리", "곡류", 7, { a: "보리쌀,찰보리" }),
  f("mallow", "아욱", "채소류", 7),
  f("onion", "양파", "채소류", 7, { a: "양파즙,적양파,햇양파", note: "맛국물(348쪽)에는 6개월부터 넣어 우리고 건져 내요" }),
  f("jujube", "마른 대추", "채소류", 7, { a: "대추,건대추", choke: "씨를 빼고 다져서" }),
  f("korean_melon", "참외", "과일류", 7, { a: "꿀참외" }),
  f("cod", "대구", "생선류", 7, { a: "대구살,흰살생선", allergen: "fish" }),
  f("yellow_croaker", "생조기", "생선류", 7, { a: "조기", allergen: "fish" }),
  f("pollock", "생태", "생선류", 7, { a: "명태,동태,동태살", allergen: "fish" }),
  f("sea_bream", "도미", "생선류", 7, { a: "도미살,참돔", allergen: "fish" }),
  f("flatfish", "광어", "생선류", 7, { a: "넙치", allergen: "fish" }),
  f("atka_mackerel", "임연수어", "생선류", 7, { a: "이면수,임연수", allergen: "fish" }),
  f("sole", "가자미", "생선류", 7, { a: "가자미살", allergen: "fish" }),
  f("hairtail", "갈치", "생선류", 7, { allergen: "fish" }),
  f("dried_pollock", "황태", "생선류", 7, { a: "황태채", allergen: "fish", note: "물에 담가 짠기를 빼고 써요" }),
  f("miyeok", "미역", "해조류", 7, { a: "불린미역,자른미역,건미역", note: IODINE }),
  f("parae", "파래", "해조류", 7, { note: IODINE }),
  f("egg_yolk", "달걀노른자", "유제품·알류", 7, { a: "노른자,계란노른자", allergen: "egg", bookAllergy: "알레르기가 있으면 돌 이후", note: "완전히 익혀서" }),
  f("soybean", "대두", "콩·견과류", 7, { a: "메주콩,백태,콩", allergen: "soy", choke: "껍질을 벗겨 으깨서" }),
  f("tofu", "두부", "콩·견과류", 7, { a: "연두부,순두부,부침두부,찌개두부", allergen: "soy", bookAllergy: "알레르기가 있으면 13개월부터", note: "데쳐서 써요" }),
  // ── 8개월부터
  f("plain_yogurt", "플레인 요구르트", "유제품·알류", 8, { a: "플레인요거트,플레인요구르트,무가당요거트,무가당요구르트", allergen: "milk", bookAllergy: "알레르기가 있으면 13개월부터", note: "설탕이 안 든 것으로" }),
  // ── 9개월부터
  f("black_rice", "흑미", "곡류", 9),
  f("mung_bean", "녹두", "곡류", 9),
  f("corn", "옥수수", "곡류", 9, { a: "옥수수알갱이,초당옥수수,찰옥수수", allergen: "corn", bookAllergy: "알레르기가 있으면 13개월부터", choke: "껍질을 벗겨 으깨서" }),
  f("bean_sprouts", "콩나물", "채소류", 9, { allergen: "soy", note: "머리와 꼬리를 떼고" }),
  f("mung_bean_sprouts", "숙주", "채소류", 9, { a: "숙주나물" }),
  f("lotus_root", "연근", "채소류", 9),
  f("melon", "멜론", "과일류", 9, { a: "머스크멜론" }),
  f("salmon", "연어", "생선류", 9, { allergen: "fish" }),
  f("baby_cheese", "아이용 슬라이스 치즈", "유제품·알류", 9, { a: "아기치즈,아이용치즈,유아치즈,슬라이스치즈,치즈", allergen: "milk", bookAllergy: "알레르기가 있으면 13개월부터", note: "나트륨이 적은 아이용으로" }),
  f("sesame_seed", "참깨", "콩·견과류", 9, { a: "깨소금,깨,통깨", allergen: "sesame", choke: "갈아서" }),
  f("black_sesame", "검은깨", "콩·견과류", 9, { a: "흑임자,검은깨가루", allergen: "sesame", choke: "갈아서" }),
  f("perilla_seed", "들깨", "콩·견과류", 9, { a: "들깻가루,들깨가루", choke: "갈아서" }),
  f("raisin", "건포도", "콩·견과류", 9, { choke: "불려서 잘게 다져서. 통째로는 만 4세 전까지 주지 않아요" }),
  f("pine_nut", "잣", "콩·견과류", 9, { allergen: "treenut", choke: NUTS }),
  f("sesame_oil", "참기름", "양념류", 9, { allergen: "sesame" }),
  f("perilla_oil", "들기름", "양념류", 9),
  f("vegetable_oil", "식용유", "양념류", 9, { a: "카놀라유,포도씨유,해바라기유", note: "\"식용유\"라고만 적힌 것은 콩기름일 때가 많아요. 콩 알레르기가 있으면 병의 원재료를 확인해요" }),
  f("soybean_oil", "콩기름", "양념류", 9, { a: "대두유", allergen: "soy", derived: true }),
  f("olive_oil", "올리브유", "양념류", 9, { a: "올리브오일" }),
  // ── 10개월부터
  f("flour", "밀가루", "곡류", 10, { a: "중력분,박력분,강력분", allergen: "wheat", bookAllergy: "알레르기가 있으면 13개월부터" }),
  f("radish_sprouts", "무순", "채소류", 10),
  f("persimmon_soft", "홍시", "과일류", 10, { a: "연시" }),
  f("grape", "포도", "과일류", 13, { a: "샤인머스캣,거봉,청포도", page: 346, note: "10개월 칸에 있지만 '으깨서 13개월부터'라고 적혀 있어 13개월로 뒀어요", choke: "통째로는 만 4세 전까지 주지 않아요. 껍질·씨를 빼고 으깨거나 세로로 4등분" }),
  f("dried_shrimp_broth", "마른 새우 국물", "생선류", 10, { a: "새우국물", allergen: "crustacean" }),
  f("quail_egg_yolk", "메추리알 노른자", "유제품·알류", 10, { allergen: "egg", note: "완전히 익혀 으깨서" }),
  // ── 11개월부터
  f("asparagus", "아스파라거스", "채소류", 11),
  f("agar", "우무(한천)", "해조류", 11, { a: "우무,한천,우뭇가사리", choke: "미끄러워 그냥 삼키기 쉬워요. 아주 잘게" }),
  f("acorn_jelly", "도토리묵", "기타", 11, { choke: "아주 잘게 썰어서" }),
  f("mung_jelly", "청포묵", "기타", 11, { choke: "아주 잘게 썰어서" }),
  // ── 12개월부터
  f("red_bean", "팥", "곡류", 12),
  f("bell_pepper", "피망", "채소류", 12),
  f("paprika", "파프리카", "채소류", 12),
  f("mugwort", "쑥", "채소류", 12),
  f("shepherds_purse", "냉이", "채소류", 12),
  f("bracken", "고사리", "채소류", 12),
  f("perilla_leaf", "깻잎", "채소류", 12),
  f("chicken", "닭고기(모든 부위)", "육류", 12, { a: "닭고기,닭,닭다리살,닭다리,닭날개,닭볶음탕용닭,영계", note: "닭 가슴살·안심은 6개월부터 돼요" }),
  f("persimmon", "단감", "과일류", 12, { a: "감" }),
  f("dried_anchovy", "마른 멸치", "생선류", 12, { a: "멸치,잔멸치,국물용멸치,국멸치,볶음멸치", allergen: "fish", note: "물에 불려 짠기를 완전히 빼고 다져서. 멸치 국물은 13개월부터" }),
  f("flying_fish_roe", "날치알", "생선류", 12, { allergen: "fish", limit: true, note: SALTY }),
  f("drink_yogurt", "액상 요구르트", "유제품·알류", 12, { a: "요구르트,요거트,마시는요구르트,야쿠르트", allergen: "milk", limit: true, note: "단맛이 강해 되도록 늦게. 무가당 플레인 요구르트는 8개월부터 돼요" }),
  f("butter", "버터", "유제품·알류", 12, { allergen: "milk", bookAllergy: "알레르기가 있으면 생우유에 적응한 뒤" }),
  f("doenjang", "된장", "양념류", 12, { allergen: ["soy", "wheat"], limit: true, note: SALTY }),
  f("miso", "미소 된장", "양념류", 12, { allergen: ["soy", "wheat"], a: "미소,일본된장", limit: true, note: SALTY }),
  f("jelly", "젤리류", "기타", 12, { a: "젤리", limit: true, choke: "자료는 12개월부터지만 질식 위험이 커서 만 4세 전까지는 권하지 않아요" }),
  f("bread", "식빵", "기타", 12, { a: "빵,모닝빵,토스트", allergen: ["wheat", "milk", "egg"], bookAllergy: "알레르기가 있으면 의사와 상의한 뒤" }),
  // ── 13개월부터
  f("job_tears", "율무", "곡류", 13),
  f("somyeon", "소면", "국수류", 13, { a: "국수,중면,잔치국수", allergen: "wheat", note: "3cm로 잘라 숟가락으로" }),
  f("kalguksu", "칼국수", "국수류", 13, { a: "칼국수면", allergen: "wheat", note: "3cm로 잘라 숟가락으로" }),
  f("udon", "우동", "국수류", 13, { a: "우동면", allergen: "wheat", note: "3cm로 잘라 숟가락으로" }),
  f("pasta", "파스타", "국수류", 13, { a: "스파게티,스파게티면,파스타면,마카로니", allergen: "wheat", note: "3cm로 잘라 숟가락으로" }),
  f("glass_noodle", "당면", "국수류", 13, { note: "3cm로 잘라 숟가락으로" }),
  f("buckwheat_noodle", "메밀국수", "국수류", 13, { a: "메밀,메밀면,소바", allergen: ["buckwheat", "wheat"], bookAllergy: "알레르기가 있으면 25개월부터" }),
  f("garlic_chive", "부추", "채소류", 13),
  f("eggplant", "가지", "채소류", 13),
  f("tomato", "토마토", "채소류", 13, { a: "완숙토마토,찰토마토" }),
  f("cherry_tomato", "방울토마토", "채소류", 13, { a: "대추방울토마토", choke: "통째로는 만 4세 전까지 주지 않아요. 세로로 4등분" }),
  f("taro", "토란", "채소류", 13),
  f("bamboo_shoot", "죽순", "채소류", 13),
  f("beef_brisket", "쇠고기 양지·사태", "육류", 13, { a: "양지,사태,양지머리,소양지,소사태,국거리,소고기국거리,한우국거리", note: "살코기만. 맛국물(348쪽)로 우려 국물만 쓰는 건 6개월부터" }),
  f("pork", "돼지고기 안심", "육류", 13, { a: "돼지고기,돼지안심,돼지등심,돼지고기안심,돼지고기등심,돈육,돼지앞다리,돼지뒷다리,간돼지고기,다진돼지고기", allergen: "pork", note: "기름 없는 안심부터" }),
  f("tangerine", "귤", "과일류", 13, { a: "감귤,한라봉,천혜향,레드향" }),
  f("orange", "오렌지", "과일류", 13),
  f("pineapple", "파인애플", "과일류", 13),
  f("mango", "망고", "과일류", 13, { a: "애플망고" }),
  f("lemon", "레몬", "과일류", 13),
  f("strawberry", "딸기", "과일류", 13),
  f("kiwi", "키위", "과일류", 13, { a: "골드키위,참다래", allergen: "kiwi", note: "345쪽: 돌이 지나면 신맛이 적은 골드키위부터" }),
  f("green_kiwi", "그린키위", "과일류", 24, { allergen: "kiwi", page: 345, note: "두 돌 이후 조금씩, 한 번에 1개까지" }),
  f("mackerel", "고등어", "생선류", 24, { a: "자반고등어", allergen: "fish", page: 345, note: "347쪽은 13개월, 345쪽은 두 돌 이후로 적혀 있어 늦은 쪽으로 뒀어요. 껍질은 빼고, 자반은 먹이지 않아요" }),
  f("spanish_mackerel", "삼치", "생선류", 13, { allergen: "fish" }),
  f("squid", "오징어", "생선류", 13, { allergen: "shellfish", choke: "질겨요. 아주 잘게 다져서" }),
  f("dried_pollack_bukeo", "북어", "생선류", 13, { a: "북어채", allergen: "fish" }),
  f("whitebait", "뱅어포", "생선류", 13, { allergen: "fish" }),
  f("tuna", "냉동 참치", "생선류", 13, { a: "참치", allergen: "fish", limit: true, note: "큰 참치는 수은이 많아요. 눈다랑어는 어린아이에게 먹이지 않아요 (CDC)" }),
  f("crab", "게", "생선류", 13, { a: "꽃게,대게,게살", allergen: "crustacean" }),
  f("shrimp", "새우", "생선류", 13, { a: "새우살,칵테일새우,흰다리새우,대하", allergen: "crustacean", bookAllergy: "알레르기가 있으면 25개월부터" }),
  f("clam", "조개류", "조개류", 13, { a: "조개,모시조개,홍합,대합,맛조개,소라,바지락,전복,굴,조갯살,가리비", allergen: "shellfish", bookAllergy: "알레르기가 있으면 모든 조개류는 25개월부터", note: "한 가지 먹일 때마다 5일쯤 지켜봐요. 완전히 익혀서" }),
  f("egg_white", "달걀흰자", "유제품·알류", 13, { a: "흰자,계란흰자", allergen: "egg", bookAllergy: "알레르기가 있으면 25개월부터", note: "처음엔 1/4개, 일주일에 3개쯤" }),
  f("quail_egg", "메추리알 흰자", "유제품·알류", 13, { a: "메추리알,깐메추리알", allergen: "egg", bookAllergy: "알레르기가 있으면 25개월부터", choke: "통째로 주지 않고 잘라서. 노른자만은 10개월부터" }),
  f("milk", "생우유", "유제품·알류", 13, { a: "우유,흰우유,저지방우유,멸균우유", allergen: "milk", bookAllergy: "알레르기가 있으면 의사와 상의한 뒤", note: "돌 전에는 음료로 주지 않아요. 하루 50~100ml로 2일쯤 보고, 괜찮으면 400~500ml까지" }),
  f("cream", "생크림", "유제품·알류", 13, { a: "휘핑크림", allergen: "milk", limit: true }),
  f("condensed_milk", "연유", "유제품·알류", 24, { allergen: "milk", limit: true, note: "설탕이 많아 두 돌까지는 피해요" }),
  f("fried_tofu", "유부", "콩·견과류", 13, { allergen: "soy", note: "끓는 물에 데쳐 기름을 빼고" }),
  f("soy_milk", "두유", "콩·견과류", 13, { allergen: "soy", note: "무가당으로" }),
  f("green_bean", "껍질콩", "콩·견과류", 13, { a: "그린빈" }),
  f("pistachio", "피스타치오", "콩·견과류", 13, { allergen: "treenut", choke: NUTS }),
  f("walnut", "호두", "콩·견과류", 13, { allergen: "treenut", choke: NUTS }),
  f("sunflower_seed", "해바라기씨", "콩·견과류", 13, { choke: NUTS }),
  f("ginkgo", "은행", "콩·견과류", 13, { a: "은행알", limit: true, choke: "독성이 있어 꼭 익히고 어린이는 하루 2~3알을 넘기지 않아요. 으깨서" }),
  f("salt", "소금", "양념류", 13, { a: "천일염,꽃소금,구운소금,굵은소금,맛소금,죽염,허브솔트,핑크솔트,히말라야소금,함초소금,salt", limit: true, note: SALTY }),
  f("sugar", "설탕", "양념류", 24, { a: "비정제설탕,유기농설탕,원당,슈가파우더,sugar,흑설탕,황설탕,백설탕", limit: true, note: "자료는 13개월부터(360쪽은 7개월부터)지만 적용하지 않아요. 두 돌 전에는 첨가당을 피하라는 게 지금 권고예요 (CDC)" }),
  f("soy_sauce", "간장", "양념류", 13, { a: "국간장,진간장,양조간장", allergen: ["soy", "wheat"], limit: true, note: SALTY }),
  f("ketchup", "토마토케첩", "양념류", 13, { a: "케첩,케찹", limit: true, note: "360쪽은 후기부터 아주 조금이라고도 적었지만 월령표(347쪽)를 따랐어요" }),
  f("mayonnaise", "마요네즈", "양념류", 13, { a: "마요", allergen: ["egg", "soy"], limit: true, note: "달걀흰자가 들어 있어 돌 전에는 안 돼요 (345쪽)" }),
  f("vinegar", "식초", "양념류", 13, { limit: true }),
  f("oyster_sauce", "굴 소스", "양념류", 13, { allergen: ["shellfish", "soy", "wheat"], limit: true, note: SALTY }),
  f("curry", "카레", "기타", 13, { allergen: ["wheat", "milk", "soy"], a: "카레가루,카레분말", limit: true, note: SALTY }),
  f("cereal", "콘플레이크", "기타", 13, { allergen: ["corn", "wheat", "treenut"], a: "시리얼,그래놀라", limit: true, note: "무가당으로" }),
  f("honey", "꿀", "기타", 13, { a: "벌꿀,아카시아꿀,잡화꿀,사양벌꿀,마누카,honey", note: "돌 전에는 익힌 것도, 꿀이 든 과자·음료도 절대 안 돼요 (영아 보툴리누스증). 345쪽: 돌 뒤에는 고기 잴 때 조금, 그냥 먹는 건 24개월부터" }),
  f("konjac", "곤약", "기타", 13, { choke: "질기고 미끄러워 목이 막히기 쉬워요. 곤약 젤리는 주지 않아요" }),
  f("cake", "케이크", "기타", 13, { a: "카스텔라,핫케이크,팬케이크", allergen: ["egg", "wheat", "milk"], limit: true }),
  f("ham", "햄", "기타", 13, { allergen: ["pork", "soy", "milk"], a: "스팸,베이컨,슬라이스햄", limit: true, note: "염분·첨가물이 많아 되도록 먹이지 않아요" }),
  f("sausage", "소시지", "기타", 13, { allergen: ["pork", "soy", "milk", "wheat"], a: "비엔나소시지,후랑크소시지", limit: true, choke: "동그랗게 썰지 않고 세로로 잘게", note: "염분·첨가물이 많아 되도록 먹이지 않아요" }),
  f("nugget", "치킨 너깃", "기타", 13, { allergen: ["wheat", "soy", "egg", "milk"], a: "너깃,너겟,치킨너겟", limit: true }),
  f("jam", "딸기 잼", "기타", 24, { a: "잼,딸기잼", limit: true, note: "설탕이 많아 두 돌까지는 피해요" }),
  f("crab_stick", "게맛살", "기타", 13, { allergen: ["fish", "crustacean", "egg", "wheat", "soy"], a: "맛살,크래미", limit: true }),
  // ── 접힌 칸 A (14 또는 18개월)
  f("mozzarella", "모차렐라 치즈", "유제품·알류", 18, { a: "모짜렐라,모짜렐라치즈,피자치즈", allergen: "milk", unsure: FOLD_A }),
  f("pumpkin_seed", "호박씨", "콩·견과류", 18, { choke: NUTS, unsure: FOLD_A }),
  f("chili_powder", "고춧가루", "양념류", 18, { a: "고추가루", limit: true, unsure: FOLD_A }),
  f("gochujang", "고추장", "양념류", 18, { allergen: ["soy", "wheat"], a: "초고추장,쌈장", limit: true, unsure: FOLD_A }),
  // ── 접힌 칸 B (15 또는 25개월)
  f("grain_mix", "혼합 잡곡(선식·미숫가루)", "곡류", 25, { allergen: ["soy", "wheat", "buckwheat", "sesame", "treenut", "corn"], a: "선식,미숫가루,혼합잡곡,잡곡", unsure: FOLD_B }),
  f("pork_belly", "돼지고기 삼겹살", "육류", 25, { a: "삼겹살,돼지삼겹살,돼지갈비,오겹살,목살,돼지목살,항정살", allergen: "pork", unsure: FOLD_B }),
  f("gulbi", "굴비", "생선류", 25, { allergen: "fish", limit: true, note: SALTY, unsure: FOLD_B }),
  f("dried_shrimp", "마른 새우", "생선류", 25, { a: "건새우", allergen: "crustacean", unsure: FOLD_B, note: "국물로만 쓰는 건 10개월부터" }),
  f("almond", "아몬드", "콩·견과류", 25, { allergen: "treenut", choke: NUTS, unsure: FOLD_B }),
  f("chocolate", "초콜릿", "기타", 25, { allergen: ["milk", "soy"], a: "초코", limit: true, unsure: FOLD_B, note: "당과 카페인이 있어 되도록 늦게" }),
  f("fish_cake", "어묵", "기타", 25, { allergen: ["fish", "wheat", "soy", "egg", "crustacean"], a: "오뎅", limit: true, unsure: FOLD_B }),
  f("ginseng", "인삼", "기타", 25, { a: "홍삼,수삼", limit: true, unsure: FOLD_B, note: "아이에게 먹이기 전에 의사와 상의해요" }),
  // ── 월령표에는 없고 자료의 다른 쪽에 나오는 것
  f("peanut", "땅콩", "콩·견과류", 15, { a: "땅콩버터,볶음땅콩,피넛버터", allergen: "peanut", page: 345, derived: true, choke: NUTS, note: "자료는 15개월부터(2알쯤 갈아 죽에, 괜찮으면 4~5알)예요. 지금 지침은 땅콩을 일부러 늦추지 말라고 해요. 심한 아토피나 달걀 알레르기가 있으면 의사와 먼저 상의해요" }),
  f("egg", "달걀(전란)", "유제품·알류", 13, { a: "달걀,계란,유정란,구운란,달걀물,계란물,전란", allergen: "egg", page: 345, derived: true, note: "완숙 노른자만은 7개월부터, 흰자는 13개월부터로 적혀 있어요. 완전히 익혀서" }),
  f("beef_fatty", "쇠고기 기름진 부위", "육류", 13, { a: "등심,소등심,한우등심,갈비,소갈비,차돌박이,차돌,우삼겹,불고기감,부채살,채끝", page: 347, derived: true, note: "자료에 없는 부위예요. 기름이 많아 안심·우둔 같은 살코기를 권해요" }),
  f("green_onion", "대파", "채소류", 6, { a: "파,쪽파,실파", page: 348, derived: true, note: "맛국물에 넣어 우리고 건져 내요. 국 건더기로는 유아식부터" }),
  f("old_pumpkin", "늙은 호박", "채소류", 10, { a: "늙은호박", page: 359, derived: true }),
  f("bonito", "가다랑어포", "생선류", 7, { a: "가쓰오부시,가다랑어국물", allergen: "fish", page: 349, derived: true, note: "제목은 6개월부터, 설명은 중기부터라 늦은 쪽(7개월)으로 뒀어요" }),
  f("anchovy_broth", "멸치 국물", "생선류", 13, { a: "멸치육수,멸치다시마육수", allergen: "fish", page: 349, derived: true, note: "짠맛이 강해 완료기부터" }),
  f("seafood_broth", "해물 국물", "조개류", 13, { a: "해물육수,조개국물", allergen: ["shellfish", "crustacean", "fish"], page: 349, derived: true }),
  f("formula", "분유물", "유제품·알류", 4, { a: "분유,조제유", allergen: "milk", page: 357, derived: true, note: "평소 먹던 분유를 탄 물" }),
  f("breast_milk", "모유", "유제품·알류", 0, { page: 357, derived: true, note: "먹던 그대로예요. 우유 알레르기가 있으면 엄마가 먹는 유제품도 의사와 상의해요" }),
  f("veg_broth", "채소 국물", "채소류", 6, { a: "채수,채소육수,야채육수,야채국물,버섯국물,표고버섯국물", page: 348, derived: true, note: "간을 하지 않은 것" }),
  f("chicken_broth", "닭고기 국물", "육류", 6, { a: "닭육수,닭고기육수,닭국물", page: 348, derived: true, note: "간을 하지 않은 것" }),
  f("pudding", "푸딩", "기타", 13, { a: "커스터드푸딩,우유푸딩", allergen: ["milk", "egg"], derived: true, limit: true, note: "설탕이 많아 되도록 늦게" }),
  f("rice_cooked", "진밥·밥", "곡류", 10, { a: "진밥,밥,무른밥,쌀밥,흰밥,흰쌀밥", page: 342, derived: true, note: "10개월부터 무른 밥, 13개월부터 진밥" }),
  f("starch", "전분", "양념류", 13, { a: "전분물,녹말,옥수수전분,전분가루", allergen: "corn", page: 361, derived: true, note: "그냥 전분은 옥수수로 만든 것이 많아요" }),
  f("potato_starch", "감자 전분", "양념류", 13, { a: "감자전분가루", page: 361, derived: true }),
  f("white_kimchi", "아이용 백김치", "기타", 13, { allergen: ["crustacean", "fish"], a: "백김치", page: 361, derived: true, limit: true, note: "물기를 짜서 짠기를 빼고" }),
  f("kimchi", "배추김치", "기타", 16, { allergen: ["crustacean", "fish"], a: "김치,신김치,묵은지,포기김치,깍두기", page: 364, derived: true, limit: true, note: "유아식 국에서 물에 헹궈 조금만" }),
  f("garlic", "마늘", "채소류", 16, { a: "다진마늘,깐마늘,통마늘", page: 365, derived: true, note: "자료에서는 유아식 국에 약간만 써요" }),
  f("soybean_powder", "콩가루", "콩·견과류", 16, { a: "날콩가루,볶은콩가루", allergen: "soy", page: 365, derived: true }),
  f("barley_tea", "보리차", "기타", 7, { page: 366, derived: true, note: "처음엔 반응을 살펴요. 설사·구토로 탈수가 걱정될 때 치료용으로 쓰면 안 돼요" }),
  f("corn_tea", "옥수수차", "기타", 13, { page: 366, derived: true, allergen: "corn" }),
  f("cassia_tea", "결명자차", "기타", 13, { a: "결명자", page: 366, derived: true }),
  f("brown_rice_tea", "현미차", "기타", 13, { page: 366, derived: true }),
  f("water", "물", "기타", 4, { a: "식힌물,끓여식힌물,끓는물,따뜻한물,미지근한물,찬물,뜨거운물,온수,생수,끓인물,정수물,정수", page: 350, derived: true, note: "이유식 뒤 한두 숟가락. 음료로 마시는 물은 6개월부터 조금씩" }),
];
