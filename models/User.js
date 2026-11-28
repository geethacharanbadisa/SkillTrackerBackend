import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
  },

  password: {
    type: String,
    required: true,
  },

  // One active session per account: the token issued at login carries this id.
  sessionId: {
    type: String,
    default: null,
  },

  // Updated (at most every 10s) by authMiddleware, used to detect a live takeover.
  lastSeen: {
    type: Date,
    default: null,
  },
});

const User = mongoose.model("User", userSchema);
export default User;
