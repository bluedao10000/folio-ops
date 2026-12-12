import type { Hooks } from "../../contracts/ops-types";

export const demoEpisodes: readonly Hooks[] = [{
  workSlug: "kusuriya-s3-2026",
  chapterSlug: "episode-11",
  workTitle: "药屋少女的呢喃 第三季",
  episode: 11,
  characterSlug: "maomao",
  characterName: "猫猫",
  sceneId: "west-capital-banquet-maomao",
  hook: "西都夜宴上，陆孙替猫猫换了鱼脍，又不经意地夸起她的发簪。桌上在聊吃喝，外使却突然提起北方的虫灾。",
  question: "陆孙先替你换鱼脍，又盯住你的发簪。你是从哪句话开始觉得这顿饭不对劲的？",
  highlights: ["猫猫被罗半催着盛装赴宴，第一件事是看看这套发饰能不能趁早卸下来。", "外使把北方的虫灾带进席间话题。"],
  conflicts: ["陆孙的殷勤既可能是礼数，也可能是试探。猫猫决定先看他在意谁的反应。"],
  questions: [
    "陆孙先替你换鱼脍，又盯住你的发簪。你是从哪句话开始觉得这顿饭不对劲的？",
    "提到北方的虫子时，你为什么先去看外使的手？",
  ],
}, {
  workSlug: "cowboy-bebop-tv",
  chapterSlug: "asteroid-blues",
  workTitle: "星际牛仔",
  episode: 1,
  characterSlug: "katerina",
  characterName: "卡特琳娜",
  sceneId: "ask-katerina",
  hook: "卡特琳娜和阿西莫夫一起走进酒吧。阿西莫夫满心想着成交，卡特琳娜先打量起哪儿还能出去。",
  question: "你刚进酒吧就留意出口，是在给你们俩找退路吗？",
  highlights: ["两人需要卖掉阿西莫夫手里的货，才能攒够离开的路费。"],
  conflicts: ["阿西莫夫只想尽快找到买家，卡特琳娜还在想散场时两人能不能一起离开。"],
  questions: ["你刚进酒吧就留意出口，是在给你们俩找退路吗？"],
}];

export const demoReplies: Record<string, string> = {
  "cowboy-bebop-tv": "门离他太远，离我倒近。等价钱谈拢了再找路就晚了。先问你一句，倘若门外有人守着，你打算让我们怎么出去？",
  "kusuriya-s3-2026": "（抬手松了松发簪）鱼换得太快。快得像他早就知道我不碰哪一碟。至于虫子，那位外使开口时，我留意的是谁先放下了筷子。你若也在桌边，会先看哪一个？",
};
