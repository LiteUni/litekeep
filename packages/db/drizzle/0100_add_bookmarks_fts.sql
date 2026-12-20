CREATE VIRTUAL TABLE IF NOT EXISTS `bookmarks_fts` USING fts5(
  `bookmarkId` UNINDEXED,
  `userId` UNINDEXED,
  `url`,
  `title`,
  `description`,
  `note`,
  `summary`,
  `content`,
  `author`,
  `publisher`,
  `tags`,
  tokenize = 'unicode61 remove_diacritics 2'
);
