const Contact = require('../model/contact_model');
const db = require('../config/db');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');

const loadContactSnapshot = async (id) => {
  const [cRows] = await db.query('SELECT * FROM contacts WHERE id = ? LIMIT 1', [id]);
  if (!cRows.length) return null;
  const contact = cRows[0];
  const [custRows] = await db.query('SELECT * FROM customer_details WHERE contact_id = ? LIMIT 1', [id]);
  const [suppRows] = await db.query('SELECT * FROM supplier_details WHERE contact_id = ? LIMIT 1', [id]);
  return {
    contact,
    customer_details: custRows[0] || null,
    supplier_details: suppRows[0] || null
  };
};

const contactController = {
  createContact: async (req, res) => {
    try {
      // Check lock based on contact type
      const contactType = req.body.type;
      if (contactType === 'Customer') {
        const isLocked = await SalesLock.isLocked('customers');
        if (isLocked) {
          return res.status(403).json({
            success: false,
            message: 'Customers are currently locked. Cannot create customers.'
          });
        }
      } else if (contactType === 'Supplier') {
        const isLocked = await SalesLock.isLocked('suppliers');
        if (isLocked) {
          return res.status(403).json({
            success: false,
            message: 'Suppliers are currently locked. Cannot create suppliers.'
          });
        }
      }

      const created_by = req.user.id;

      // The file path will be available in req.file.path
      const image_url = req.file ? req.file.path.replace(/\\/g, '/') : null;

      // The rest of the form data is in req.body
      const contactData = {
        ...req.body,
        details: typeof req.body.details === 'string' ? JSON.parse(req.body.details) : req.body.details, // The details object will be a string, so we parse it
        image_url: image_url, // Add the image path
        created_by: created_by
      };

      const newContact = await Contact.create(contactData);
      const afterSnapshot = await loadContactSnapshot(newContact.id);
      const contactLabel = `${newContact.contact_name || contactData.contact_name || ''}${newContact.code || contactData.code ? ` (${newContact.code || contactData.code})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'contacts',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newContact.id,
        record_identifier: contactLabel || `Contact #${newContact.id}`,
        record_label: contactLabel || `Contact #${newContact.id}`,
        description: `Created ${contactType || 'Contact'} ${contactLabel}`,
        target_table: 'contacts',
        undo_mode: 'DELETE_INSERTED',
        after_data: afterSnapshot || newContact,
        changes: buildCreateSnapshot(newContact),
        action_data: { table_name: 'contacts', created_ids: [newContact.id] }
      });
      res.status(201).json({ success: true, data: newContact, undoActionId });
    } catch (error) {
      console.error("Create Contact Error:", error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  // Paginated getAllContacts with multi-term search and type filter
  getAllContacts: async (req, res) => {
    try {
      const { page = 1, limit = 10000, search = '', type = '', sortBy = 'c.contact_name', sortOrder = 'ASC' } = req.body;

      const result = await Contact.findAllPaginated({
        page: parseInt(page),
        limit: parseInt(limit),
        search: search || '',
        type: type || '',
        sortBy,
        sortOrder
      });

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getContactById: async (req, res) => {
    try {
      const id = req.params.id || req.body.id;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Contact ID is required.' });
      }

      const contact = await Contact.findById(id);
      if (!contact) {
        return res.status(404).json({ success: false, message: 'Contact not found' });
      }

      res.status(200).json({ success: true, data: contact });
    } catch (error) {
      console.error('Get Contact By ID Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  updateContact: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Contact ID is required.' });
      }

      // Fetch full old record + sub-details before updating
      const oldRecord = await Contact.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Contact not found' });
      }
      const oldSnapshot = await loadContactSnapshot(id);

      // Parse details JSON if present
      if (typeof req.body.details === 'string') {
        req.body.details = JSON.parse(req.body.details);
      }

      // Include user id from auth
      req.body.updated_by = req.user.id;

      // Handle uploaded file if present
      if (req.file) {
        req.body.image_url = req.file.path.replace(/\\/g, '/');
      } else if (req.body.remove_image === 'true' || req.body.remove_image === true) {
        req.body.image_url = null;
      }
      delete req.body.remove_image;

      const updatedContact = await Contact.update(id, req.body);

      const afterSnapshot = await loadContactSnapshot(id);
      const { details, updated_by, ...mainFields } = req.body;
      const changes = compareChanges(oldRecord, { ...mainFields, ...(details || {}) });
      const contactLabel = `${updatedContact?.contact_name || oldRecord.contact_name || ''}${updatedContact?.code || oldRecord.code ? ` (${updatedContact?.code || oldRecord.code})` : ''}`;

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'contacts',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: contactLabel || `Contact #${id}`,
        record_label: contactLabel || `Contact #${id}`,
        description: `Updated contact ${contactLabel}`,
        target_table: 'contacts',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldSnapshot,
        after_data: afterSnapshot,
        changes,
        action_data: { table_name: 'contacts', previous_values: oldSnapshot ? [oldSnapshot] : [] }
      });
      res.status(200).json({ success: true, message: 'Contact updated successfully.', data: updatedContact, undoActionId });
    } catch (error) {
      console.error('Update Contact Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteContact: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Contact ID is required.' });
      }

      const oldSnapshot = await loadContactSnapshot(id);
      if (!oldSnapshot) {
        return res.status(404).json({ success: false, message: 'Contact not found' });
      }
      await Contact.delete(id);

      const contactLabel = `${oldSnapshot.contact.contact_name || ''}${oldSnapshot.contact.code ? ` (${oldSnapshot.contact.code})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'contacts',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: contactLabel || `Contact #${id}`,
        record_label: contactLabel || `Contact #${id}`,
        description: `Deleted contact ${contactLabel}`,
        target_table: 'contacts',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldSnapshot,
        changes: buildDeleteSnapshot(oldSnapshot.contact),
        action_data: { table_name: 'contacts', deleted_records: [oldSnapshot] }
      });
      res.status(200).json({ success: true, message: 'Contact deleted successfully.', undoActionId });
    } catch (error) {
      console.error('Delete Contact Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getAllContactCodes: async (req, res) => {
    try {
      const contactCodes = await Contact.findAllContactCodes();
      res.status(200).json({
        success: true,
        data: contactCodes.map(row => row.code)
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  // Delete all customers (contacts with type='Customer')
  deleteAllCustomers: async (req, res) => {
    try {
      const result = await Contact.deleteAllCustomers();
      await logUserActivity(req, {
        model_name: 'contacts',
        action_type: 'DELETE',
        description: `Deleted all customers (${result.deletedCount} records)`
      });
      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} customers`,
        deletedCount: result.deletedCount
      });
    } catch (error) {
      console.error('Delete All Customers Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Delete all suppliers (contacts with type='Supplier')
  deleteAllSuppliers: async (req, res) => {
    try {
      const result = await Contact.deleteAllSuppliers();
      await logUserActivity(req, {
        model_name: 'contacts',
        action_type: 'DELETE',
        description: `Deleted all suppliers (${result.deletedCount} records)`
      });
      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} suppliers`,
        deletedCount: result.deletedCount
      });
    } catch (error) {
      console.error('Delete All Suppliers Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Batch delete multiple contacts by IDs
  batchDeleteContacts: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Request body must contain ids array.' });
      }

      let deletedCount = 0;
      const failed = [];
      const deletedSnapshots = [];

      for (const id of ids) {
        try {
          const snap = await loadContactSnapshot(id);
          await Contact.delete(id);
          deletedCount++;
          if (snap) deletedSnapshots.push(snap);
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (deletedSnapshots.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'contacts',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: deletedSnapshots.map((s) => s.contact.id).join(','),
          record_identifier: `${deletedSnapshots.length} Contact(s)`,
          description: `Batch deleted ${deletedSnapshots.length} contact(s)`,
          target_table: 'contacts',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedSnapshots,
          changes: { deleted_count: { old: deletedSnapshots.length, new: 0 } },
          action_data: { table_name: 'contacts', deleted_records: deletedSnapshots }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      console.error('Batch Delete Contacts Error:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }

};

module.exports = contactController;