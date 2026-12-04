export {
  getHealth,
  registerAccount,
  loginAccount,
  logoutAccount,
} from './auth'

export {
  getProfile,
  updateProfile,
  getFavorites,
  addFavorite,
  removeFavorite,
  getSearchHistory,
  clearSearchHistory,
} from './user'

export {
  getCategories,
  getVideos,
  getUpVideos,
  recommendVideos,
  getVideo,
  getVideoComments,
  getVideoDanmaku,
  getVideoSubtitles,
  getVideoAnalysis,
} from './video'
