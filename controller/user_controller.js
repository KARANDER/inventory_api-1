const User = require('../model/user_model');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot, sanitizeRecord } = require('../utils/compareChanges');

const userController = {
  // Get all users
  getAll: async (req, res) => {
    try {
      const users = await User.getAll();
      res.status(200).json({
        success: true,
        data: users
      });
    } catch (error) {
      console.error('Error in getAll users:', error);
      res.status(500).json({
        success: false,
        message: 'Server error.',
        error: error.message
      });
    }
  },

  // Get user by ID
  getById: async (req, res) => {
    try {
      const { id } = req.body;

      if (!id) {
        return res.status(400).json({
          success: false,
          message: 'User ID is required.'
        });
      }

      const user = await User.findById(id);

      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User not found.'
        });
      }

      res.status(200).json({
        success: true,
        data: user
      });
    } catch (error) {
      console.error('Error in getById user:', error);
      res.status(500).json({
        success: false,
        message: 'Server error.',
        error: error.message
      });
    }
  },

  // --- MODIFIED register function ---
  register: async (req, res) => {
    try {
      // 'permissions' is now expected in the body, e.g., ["receipts", "payments"]
      const { user_name, email, password, permissions } = req.body;

      if (!user_name || !password) {
        return res.status(400).json({
          success: false,
          message: 'Username and password are required.'
        });
      }

      const trimmedUsername = user_name.trim();

      // Check if username already exists
      const existingUserByName = await User.findByUsername(trimmedUsername);
      if (existingUserByName) {
        return res.status(409).json({
          success: false,
          message: 'An account with this username already exists.'
        });
      }

      // If email is provided, validate it's unique; otherwise fallback to unique safe local email
      const cleanEmail = email && email.trim() ? email.trim() : `${trimmedUsername}@local`;
      if (email && email.trim()) {
        const existingUserByEmail = await User.findByEmail(cleanEmail);
        if (existingUserByEmail) {
          return res.status(409).json({
            success: false,
            message: 'An account with this email already exists.'
          });
        }
      }

      // Pass permissions to the create function
      const newUser = await User.create({ user_name: trimmedUsername, email: cleanEmail, password, permissions });

      // Log user creation (if req.user exists)
      if (req.user) {
        const cleanNewUser = sanitizeRecord(newUser);
        await recordAuditAndUndo(req, {
          model_name: 'users',
          action_type: 'CREATE',
          undo_action_type: 'CREATE_RECORD',
          record_id: newUser.id,
          record_identifier: trimmedUsername,
          record_label: trimmedUsername,
          description: `Created user ${trimmedUsername}`,
          target_table: 'users',
          undo_mode: 'DELETE_INSERTED',
          after_data: cleanNewUser,
          changes: buildCreateSnapshot({ ...cleanNewUser, permissions }),
          action_data: { table_name: 'users', created_ids: [newUser.id] }
        });
      }

      // No token is generated on creation anymore, as an admin is creating the user.
      res.status(201).json({
        success: true,
        message: 'User created successfully.',
        data: newUser
      });

    } catch (error) {
      console.error('Registration Error:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          success: false,
          message: 'An account with this username or email already exists.'
        });
      }

      res.status(500).json({
        success: false,
        message: 'Server error during registration.',
        error: error.message
      });
    }
  },

  // Update user
  update: async (req, res) => {
    try {
      const { id, user_name, email, password, permissions } = req.body;

      if (!id) {
        return res.status(400).json({
          success: false,
          message: 'User ID is required.'
        });
      }

      const existingUser = await User.findById(id);
      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: 'User not found.'
        });
      }

      const oldPermissions = await User.findPermissionsByUserId(id);

      const updateData = {};
      if (user_name !== undefined) updateData.user_name = user_name.trim();
      if (email !== undefined) {
        updateData.email = email && email.trim()
          ? email.trim()
          : (user_name ? `${user_name.trim()}@local` : `${existingUser.user_name}@local`);
      }
      if (password !== undefined && password) updateData.password = password;
      if (permissions !== undefined) updateData.permissions = permissions;

      const updatedUser = await User.update(id, updateData);

      const oldUserSnapshot = {
        user: { id: existingUser.id, user_name: existingUser.user_name, email: existingUser.email },
        permissions: oldPermissions || []
      };
      const newUserSnapshot = {
        user: { id: updatedUser.id, user_name: updatedUser.user_name, email: updatedUser.email },
        permissions: permissions !== undefined ? permissions : (oldPermissions || [])
      };
      const userChanges = compareChanges(
        { user_name: existingUser.user_name, email: existingUser.email, permissions: oldPermissions || [] },
        { user_name: updatedUser.user_name, email: updatedUser.email, permissions: newUserSnapshot.permissions }
      ) || {};
      if (password) {
        userChanges.password = { old: '****', new: 'Updated' };
      }

      await recordAuditAndUndo(req, {
        model_name: 'users',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedUser.user_name,
        record_label: updatedUser.user_name,
        description: `Updated user ${updatedUser.user_name}`,
        target_table: 'users',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldUserSnapshot,
        after_data: newUserSnapshot,
        changes: userChanges,
        action_data: { table_name: 'users', previous_values: [oldUserSnapshot] }
      });

      res.status(200).json({
        success: true,
        message: 'User updated successfully.',
        data: updatedUser
      });

    } catch (error) {
      console.error('Update Error:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          success: false,
          message: 'An account with this email already exists.'
        });
      }

      res.status(500).json({
        success: false,
        message: 'Server error during update.',
        error: error.message
      });
    }
  },

  // Delete user
  delete: async (req, res) => {
    try {
      const { id } = req.body;

      if (!id) {
        return res.status(400).json({
          success: false,
          message: 'User ID is required.'
        });
      }

      const existingUser = await User.findById(id);
      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: 'User not found.'
        });
      }

      const deleted = await User.delete(id);

      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: 'User not found.'
        });
      }

      const cleanDeletedUser = sanitizeRecord(existingUser);
      await logUserActivity(req, {
        model_name: 'users',
        action_type: 'DELETE',
        record_id: id,
        record_identifier: existingUser.user_name,
        record_label: existingUser.user_name,
        description: `Deleted user ${existingUser.user_name}`,
        before_data: cleanDeletedUser,
        changes: buildDeleteSnapshot(cleanDeletedUser)
      });

      res.status(200).json({
        success: true,
        message: 'User deleted successfully.'
      });

    } catch (error) {
      console.error('Delete Error:', error);
      res.status(500).json({
        success: false,
        message: 'Server error during deletion.',
        error: error.message
      });
    }
  },

  // --- MODIFIED login function ---
  login: async (req, res) => {
    try {
      const { email, username, identifier: customIdentifier, password } = req.body;
      const identifier = (customIdentifier || username || email || '').trim();

      if (!identifier || !password) {
        return res.status(400).json({
          success: false,
          message: 'Username/Email and password are required.'
        });
      }

      const user = await User.findByUsernameOrEmail(identifier);
      if (!user) {
        return res.status(401).json({ success: false, message: 'Invalid credentials.' });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(401).json({ success: false, message: 'Invalid credentials.' });
      }

      // --- Fetch permissions and add them to the token ---
      const permissions = await User.findPermissionsByUserId(user.id);

      const payload = {
        id: user.id,
        email: user.email,
        name: user.user_name,
        permissions: permissions // Embed permissions in the token
      };

      const token = jwt.sign(
        payload,
        process.env.JWT_SECRET,
      );

      // Log login activity with client IP preserved from original req
      const tempReq = {
        user: { id: user.id, name: user.user_name },
        headers: req.headers,
        ip: req.ip,
        socket: req.socket,
        connection: req.connection
      };
      await logUserActivity(tempReq, {
        model_name: 'users',
        action_type: 'LOGIN',
        record_id: user.id,
        record_identifier: user.user_name,
        record_label: user.user_name,
        description: `User ${user.user_name} logged in`
      });

      res.status(200).json({
        success: true,
        message: 'Logged in successfully.',
        token: token
      });

    } catch (error) {
      console.error('Login Error:', error);
      res.status(500).json({
        success: false,
        message: 'Server error during login.',
        error: error.message
      });
    }
  }
};

module.exports = userController;