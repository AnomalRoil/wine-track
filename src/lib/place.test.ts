import { describe, expect, it } from 'vitest'
import { nameWithoutSite, nameWithSite, placeLine, shownAppellation, splitSite } from './place'

describe('placeLine', () => {
  const cases = [
    { name: 'all parts', appellation: 'Pauillac', region: 'Bordeaux', country: 'France', want: 'Pauillac · Bordeaux, France' },
    { name: 'no appellation', appellation: '', region: 'Bordeaux', country: 'France', want: 'Bordeaux, France' },
    { name: 'no region', appellation: 'Pauillac', region: '', country: 'France', want: 'Pauillac, France' },
    { name: 'appellation only', appellation: 'Pauillac', region: '', country: '', want: 'Pauillac' },
    { name: 'no country', appellation: 'Pauillac', region: 'Bordeaux', country: '', want: 'Pauillac · Bordeaux' },
    { name: 'appellation repeats region', appellation: 'champagne ', region: 'Champagne', country: 'France', want: 'Champagne, France' },
    { name: 'accents ignored', appellation: 'Côte Rôtie', region: 'Cote Rotie', country: '', want: 'Cote Rotie' },
    { name: 'blanks', appellation: ' ', region: ' ', country: ' ', want: '' },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(placeLine(c)).toBe(c.want)
    })
  }
})

describe('shownAppellation', () => {
  it('trims', () => {
    expect(shownAppellation({ appellation: ' Margaux ', region: 'Bordeaux' })).toBe('Margaux')
  })
})

describe('splitSite', () => {
  const cases = [
    { name: 'village joined to Côtes du Rhône Villages', appellation: 'Côtes du Rhône Villages Plan de Dieu', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'hyphens and accents', appellation: 'Côtes-du-Rhône Villages Plan de Dieu', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'case and no accents', appellation: 'COTES DU RHONE VILLAGES PLAN DE DIEU', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'shouted village', appellation: 'Côtes du Rhône Villages SAINT-MAURICE', site: '', want: ['Côtes du Rhône Villages', 'Saint-Maurice'] },
    { name: 'parentheses', appellation: 'Côtes du Rhône Villages (Plan de Dieu)', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'guillemets', appellation: 'Côtes du Rhône Villages « Plan de Dieu »', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'quotes', appellation: 'Côtes du Rhône Villages "Plan de Dieu"', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'Nouveau kept', appellation: 'Beaujolais-Villages Nouveau', site: '', want: ['Beaujolais-Villages Nouveau', ''] },
    { name: 'Primeur kept', appellation: 'Beaujolais Villages Primeur', site: '', want: ['Beaujolais Villages Primeur', ''] },
    { name: 'designation kept', appellation: 'Mâcon AOC', site: '', want: ['Mâcon AOC', ''] },
    { name: 'designation after a base', appellation: 'Alsace Grand Cru AOC', site: '', want: ['Alsace Grand Cru AOC', ''] },
    { name: 'Vieilles Vignes kept', appellation: 'Côtes du Rhône Villages Vieilles Vignes', site: '', want: ['Côtes du Rhône Villages Vieilles Vignes', ''] },
    { name: 'colour after the village', appellation: 'Mâcon-Lugny Blanc', site: '', want: ['Mâcon', 'Lugny'] },
    { name: 'lower-case colour after the village', appellation: 'Côtes du Rhône Villages Sablet rouge', site: '', want: ['Côtes du Rhône Villages', 'Sablet'] },
    { name: 'colour before the village', appellation: 'Mâcon Blanc Lugny', site: '', want: ['Mâcon', 'Lugny'] },
    { name: 'designation after the village', appellation: 'Côtes du Rhône Villages Plan de Dieu AOC', site: '', want: ['Côtes du Rhône Villages', 'Plan de Dieu'] },
    { name: 'separator dropped', appellation: 'Côtes du Rhône Villages - Cairanne', site: '', want: ['Côtes du Rhône Villages', 'Cairanne'] },
    { name: 'Mâcon village', appellation: 'Mâcon-Lugny', site: '', want: ['Mâcon', 'Lugny'] },
    { name: 'Mâcon-Villages kept whole', appellation: 'Mâcon-Villages', site: '', want: ['Mâcon-Villages', ''] },
    { name: 'Mâcon colour kept', appellation: 'Mâcon Rouge', site: '', want: ['Mâcon Rouge', ''] },
    { name: 'Alsace Grand Cru', appellation: 'Alsace Grand Cru Schlossberg', site: '', want: ['Alsace Grand Cru', 'Schlossberg'] },
    { name: 'Beaujolais-Villages', appellation: 'Beaujolais Villages Lantignié', site: '', want: ['Beaujolais-Villages', 'Lantignié'] },
    { name: 'base alone', appellation: 'Côtes du Rhône Villages', site: '', want: ['Côtes du Rhône Villages', ''] },
    { name: 'site already given for the same village', appellation: 'Côtes du Rhône Villages Plan de Dieu', site: 'plan-de-dieu', want: ['Côtes du Rhône Villages', 'plan-de-dieu'] },
    { name: 'another site kept as is', appellation: 'Alsace Grand Cru Schlossberg', site: 'Clos X', want: ['Alsace Grand Cru Schlossberg', 'Clos X'] },
    { name: 'other appellation', appellation: 'Meursault Premier Cru', site: 'Les Perrières', want: ['Meursault Premier Cru', 'Les Perrières'] },
    { name: 'prefix of a longer word', appellation: 'Mâconnais', site: '', want: ['Mâconnais', ''] },
    { name: 'trims', appellation: ' Morgon ', site: ' ', want: ['Morgon', ''] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const [appellation, site] = c.want
      expect(splitSite(c)).toEqual({ appellation, site })
    })
  }
})

describe('nameWithSite', () => {
  const cases = [
    { name: 'prepends the site', wine: 'Grande Réserve', site: 'Plan de Dieu', want: 'Plan de Dieu Grande Réserve' },
    { name: 'already named', wine: 'Plan de Dieu Grande Réserve', site: 'Plan de Dieu', want: 'Plan de Dieu Grande Réserve' },
    { name: 'named in another spelling', wine: 'Chablis Premier Cru, Les Perrieres', site: 'Les Perrières', want: 'Chablis Premier Cru, Les Perrieres' },
    { name: 'empty name', wine: '', site: ' Lugny ', want: 'Lugny' },
    { name: 'empty site', wine: 'Grande Réserve', site: '', want: 'Grande Réserve' },
    { name: 'word inside another', wine: 'Les Clos Grande', site: 'Clo', want: 'Clo Les Clos Grande' },
    { name: 'named without the article', wine: 'Meursault Premier Cru Perrieres', site: 'Les Perrières', want: 'Meursault Premier Cru Perrieres' },
    { name: 'named with ss for ß', wine: 'Schlossberg', site: 'Schloßberg', want: 'Schlossberg' },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(nameWithSite(c.wine, c.site)).toBe(c.want)
    })
  }
})

describe('nameWithoutSite', () => {
  const cases = [
    { name: 'drops a leading site', wine: 'Plan de Dieu Grande Réserve', site: 'plan-de-dieu', want: 'Grande Réserve' },
    { name: 'site elsewhere kept', wine: 'Grande Réserve Plan de Dieu', site: 'Plan de Dieu', want: 'Grande Réserve Plan de Dieu' },
    { name: 'name that is only the site', wine: 'Plan de Dieu', site: 'Plan de Dieu', want: 'Plan de Dieu' },
    { name: 'no site', wine: 'Grande Réserve', site: '', want: 'Grande Réserve' },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(nameWithoutSite(c.wine, c.site)).toBe(c.want)
    })
  }
})
