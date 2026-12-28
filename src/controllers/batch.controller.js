import Batch from '../models/Batch.js';
import constants from '../helpers/constants.js';

const listBatches = async (req, res, next) => {
  try {
    const { isActive } = req.body;
    const filter = { isdeleted: false };
    if (isActive !== undefined) filter.isActive = isActive;
    const batches = await Batch.find(filter).sort({ batchName: 1 });
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: { total: batches.length, batches }
    });
  } catch (err) {
    next(err);
  }
};

const viewBatch = async (req, res, next) => {
  try {
    const { batchId } = req.body;
    const batch = await Batch.findOne({ batchId, isdeleted: false });
    if (!batch) {
      return res.status(constants.HTTP.NOT_FOUND).json({
        success: false,
        message: constants.MESSAGES.NOT_FOUND
      });
    }
    return res.status(constants.HTTP.OK).json({
      success: true,
      data: batch
    });
  } catch (err) {
    next(err);
  }
};

export default { listBatches, viewBatch };
