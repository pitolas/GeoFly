import assert from 'node:assert/strict';
import test from 'node:test';
import {createDefaultProject} from '../../constants/basemaps';
import {
  parseAndValidateWgs84Origin,
  sanitizeSavedIsochroneOrigin,
} from '../isochroneOrigin';

test('parseAndValidateWgs84Origin rejeita campos vazios, formatos inválidos e limites fora do WGS84', () => {
  assert.equal(parseAndValidateWgs84Origin('', '').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-20.315570', '').ok, false);
  assert.equal(parseAndValidateWgs84Origin('', '-40.312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('abc', '-40.312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-20.315570abc', '-40.312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-20,315570', '-40,312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('90.0001', '-40.312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-91', '-40.312880').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-20.315570', '180.0001').ok, false);
  assert.equal(parseAndValidateWgs84Origin('-20.315570', '-181').ok, false);
});

test('parseAndValidateWgs84Origin aceita coordenadas decimais WGS84 válidas em [lon, lat]', () => {
  const res = parseAndValidateWgs84Origin(' -20.315570 ', ' -40.312880 ');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.origin, [-40.31288, -20.31557]);
  }

  const boundary = parseAndValidateWgs84Origin('90', '-180');
  assert.equal(boundary.ok, true);
  if (boundary.ok) {
    assert.deepEqual(boundary.origin, [-180, 90]);
  }
});

test('sanitizeSavedIsochroneOrigin e createDefaultProject garantem ausência de origem inicial e restauração apenas quando explícita', () => {
  const defaultProj = createDefaultProject();
  assert.equal(defaultProj.isochroneOrigin, null);

  assert.equal(sanitizeSavedIsochroneOrigin(undefined), null);
  assert.equal(sanitizeSavedIsochroneOrigin(null), null);
  assert.equal(sanitizeSavedIsochroneOrigin([-40.3]), null);
  assert.equal(sanitizeSavedIsochroneOrigin([Number.NaN, -20.3]), null);
  assert.equal(sanitizeSavedIsochroneOrigin([190, -20.3]), null);
  assert.equal(sanitizeSavedIsochroneOrigin([-40.3, -95]), null);
  assert.deepEqual(sanitizeSavedIsochroneOrigin([-40.31288, -20.31557]), [-40.31288, -20.31557]);
});
