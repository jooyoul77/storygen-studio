const { validateBridge, bridgeToProject, projectToBridge } = require('../services/bridgeContract');
const { importImage, storeImage } = require('../services/assets');
const { hash } = require('../services/assets');

function registerAssets(assets) {
  if (assets === undefined || assets === null) return {};
  if (typeof assets !== 'object' || Array.isArray(assets)) throw new Error('assets는 assetId: dataURI 객체여야 합니다');
  const registered = {};
  for (const [key, image] of Object.entries(assets)) {
    if (typeof image !== 'string') continue;
    if (image.startsWith('data:image/')) {
      const stored = importImage(image);
      if (key && /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(key) && stored.assetId !== key) {
        throw new Error('assetId가 이미지 해시와 일치하지 않습니다: ' + key);
      }
      registered[stored.assetId] = stored.imageUrl;
    } else if (typeof image === 'string' && /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(image)) {
      registered[key] = image;
    }
  }
  return registered;
}

exports.importBridge = (req, res) => {
  try {
    const { bridge, assets } = req.body || {};
    const errors = validateBridge(bridge);
    if (errors.length) return res.status(400).json({ error: '브리지 계약 검증 실패: ' + errors.join('; ') });
    const registered = registerAssets(assets);
    const project = bridgeToProject(bridge);
    res.json({ project, assets: registered });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.exportBridge = (req, res) => {
  try {
    const { project } = req.body || {};
    const input = project || (req.body && req.body.storyboard ? req.body : null);
    if (!input) return res.status(400).json({ error: 'project가 필요합니다' });
    res.json({ bridge: projectToBridge(input) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.importAsset = (req, res) => {
  try {
    const image = req.body?.image;
    if (typeof image !== 'string' || !image.startsWith('data:image/')) throw new Error('data URI 이미지가 필요합니다');
    const stored = importImage(image);
    res.json({ ...stored, sha256: hash(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64')) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports._registerAssets = registerAssets;
exports.storeImage = storeImage;
