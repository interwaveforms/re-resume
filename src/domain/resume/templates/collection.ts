/**
 * @file collection
 * @description Print styles with independent type scales, page margins and sidebar proportions.
 * Each style has a stable identifier: snapshots store that identifier, not a gallery position.
 */
import type { TemplateDefinition } from '../Template'
import { asTemplateId } from '../../shared/branded-id'
import { classicSingle } from './classicSingle'
import { twoColumnSidebar } from './twoColumnSidebar'
import { appearanceFor, pageSetupFor, styleToken } from './tokens'

export const studioCollection: readonly TemplateDefinition[] = [
  {
    ...twoColumnSidebar,
    id: asTemplateId('harbor'),
    name: '深海侧栏',
    description: '深色信息栏与白底正文，突出核心技能和项目。',
    tokens: {
      ...twoColumnSidebar.tokens,
      paperArt: 'harbor',
      columnRatio: 0.31,
      columnGutter: 36,
      name: styleToken(19, 700),
      sectionHeader: styleToken(12, 700),
      entryHeading: styleToken(10.5, 700),
      entryBody: styleToken(10),
      entrySpacing: 7,
      sectionSpacing: 15,
    },
    defaults: {
      appearance: { ...appearanceFor('blue', 'plain', 15, 1.45), graphics: 'badge' },
      pageSetup: pageSetupFor(38, 2, { marginTop: 46 }),
    },
  },
  {
    ...twoColumnSidebar,
    id: asTemplateId('willow'),
    name: '青藤手记',
    description: '轻色侧栏、细竖线和宽留白，方便分区浏览。',
    tokens: {
      ...twoColumnSidebar.tokens,
      paperArt: 'willow',
      columnRatio: 0.35,
      columnGutter: 32,
      name: styleToken(21, 700),
      contact: styleToken(9.5),
      entryMeta: styleToken(9),
      entryHeading: styleToken(11, 700),
      entrySpacing: 8,
      sectionSpacing: 16,
    },
    defaults: {
      appearance: { ...appearanceFor('teal', 'plain', 16, 1.5), graphics: 'line' },
      pageSetup: pageSetupFor(42, 2),
    },
  },
  {
    ...twoColumnSidebar,
    id: asTemplateId('ledger'),
    name: '分栏简报',
    description: '窄页边距与分栏细线，便于集中展示多段经历。',
    tokens: {
      ...twoColumnSidebar.tokens,
      paperArt: 'ledger',
      columnRatio: 0.29,
      columnGutter: 24,
      name: styleToken(17, 700),
      entryHeading: styleToken(10, 700),
      entryBody: styleToken(9.5),
      paragraphSpacing: 1.5,
      sectionSpacing: 10,
      entrySpacing: 5,
    },
    defaults: {
      appearance: appearanceFor('ink', 'underline', 10, 1.35),
      pageSetup: pageSetupFor(32, 2, { marginTop: 40 }),
    },
  },
  {
    ...classicSingle,
    id: asTemplateId('masthead'),
    name: '杂志刊头',
    description: '通栏色块衬托姓名，适合品牌、市场和设计方向。',
    tokens: {
      ...classicSingle.tokens,
      paperArt: 'masthead',
      name: styleToken(25, 700),
      sectionHeader: styleToken(13, 700),
      headerLayout: 'left',
      ruleAfterHeader: false,
      entrySpacing: 7,
      sectionSpacing: 18,
    },
    defaults: {
      appearance: { ...appearanceFor('rose', 'plain', 18, 1.45), graphics: 'badge' },
      pageSetup: pageSetupFor(48, 1, { marginTop: 36 }),
    },
  },
  {
    ...classicSingle,
    id: asTemplateId('timeline'),
    name: '履历时间轴',
    description: '沿左侧时间轴串联章节，突出经历的先后顺序。',
    tokens: {
      ...classicSingle.tokens,
      paperArt: 'timeline',
      headerLayout: 'left',
      ruleAfterHeader: false,
      name: styleToken(21, 700),
      sectionHeader: styleToken(12.5, 700),
      entryMeta: styleToken(9, 700),
      sectionSpacing: 16,
      entrySpacing: 6,
      paragraphSpacing: 2,
    },
    defaults: {
      appearance: { ...appearanceFor('green', 'plain', 16, 1.5), graphics: 'line' },
      pageSetup: pageSetupFor(46, 1, { marginLeft: 66 }),
    },
  },
  {
    ...classicSingle,
    id: asTemplateId('folio'),
    name: '典藏信笺',
    description: '居中署名与内嵌细框，适合学术、咨询和正式投递。',
    tokens: {
      ...classicSingle.tokens,
      paperArt: 'folio',
      name: styleToken(23, 700),
      entryHeading: styleToken(11, 700),
      entryBody: styleToken(10.5),
      sectionSpacing: 18,
      entrySpacing: 9,
      paragraphSpacing: 3,
    },
    defaults: {
      appearance: { ...appearanceFor('amber', 'underline', 18, 1.55), graphics: 'line' },
      pageSetup: pageSetupFor(62, 1),
    },
  },
]
