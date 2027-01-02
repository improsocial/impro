import { deepClone } from "/js/utils.js";
import { generateTid } from "/js/atproto.js";
import { LOGGED_OUT_FEED_URI, BSKY_LABELER_DID } from "/js/config.js";
import { getTagsFromFacets } from "/js/facetHelpers.js";
import { getFeedTypeFromUri } from "/js/dataHelpers.js";

export const THREAD_VIEW_PREF_TYPE = "app.bsky.actor.defs#threadViewPref";
export const VERIFICATION_PREF_TYPE = "app.bsky.actor.defs#verificationPrefs";

function getContentTextFromEmbed(embed) {
  const texts = [];

  switch (embed.$type) {
    case "app.bsky.embed.images":
      for (const image of embed.images) {
        if (image.alt) {
          texts.push(image.alt);
        }
      }
      break;
    case "app.bsky.embed.gallery":
      for (const item of embed.items) {
        if (item.alt) {
          texts.push(item.alt);
        }
      }
      break;
    case "app.bsky.embed.external":
      if (embed.external.title) {
        texts.push(embed.external.title);
      }
      if (embed.external.description) {
        texts.push(embed.external.description);
      }
      break;
    case "app.bsky.embed.recordWithMedia":
      texts.push(...getContentTextFromEmbed(embed.media));
      break;
  }

  return texts;
}

const WORD_BOUNDARY_REGEX = /[\s\n\t\r\f\v]+/g;
const LEADING_TRAILING_PUNCTUATION_REGEX = /(?:^\p{P}+|\p{P}+$)/gu;
const INTERNAL_PUNCTUATION_REGEX = /\p{P}+/gu;
const LANGUAGE_EXCEPTIONS = ["ja", "zh", "ko", "th", "vi"];

// Muted word matching logic to match:
// https://github.com/bluesky-social/atproto/blob/538d39e19dd4349ca1332f0848cf4b64faf5f75c/packages/api/src/moderation/mutewords.ts
function textMatchesMutedWord(text, mutedWord, languages) {
  const normalizedText = text.toLowerCase();
  const normalizedMutedWord = mutedWord.toLowerCase();
  const primaryLanguage = languages.length > 0 ? languages[0] : "";
  const isLanguageException = LANGUAGE_EXCEPTIONS.includes(primaryLanguage);
  const isSingleCharacter = normalizedMutedWord.length === 1;
  const isPhrase = normalizedMutedWord.includes(" ");
  // Substring matching for single characters, phrases, and language exceptions
  if (isSingleCharacter || isPhrase || isLanguageException) {
    return normalizedText.includes(normalizedMutedWord);
  }
  // Word boundary matching for single words
  const words = normalizedText.split(WORD_BOUNDARY_REGEX);
  for (const word of words) {
    if (!word || word.includes("/")) continue;
    const wordTrimmed = word.replace(LEADING_TRAILING_PUNCTUATION_REGEX, "");
    if (wordTrimmed === normalizedMutedWord) {
      return true;
    }
    // If word has internal punctuation, split it and check each part
    if (INTERNAL_PUNCTUATION_REGEX.test(wordTrimmed)) {
      const subWords = wordTrimmed
        .replace(INTERNAL_PUNCTUATION_REGEX, " ")
        .split(" ");
      for (const subWord of subWords) {
        if (subWord === normalizedMutedWord) {
          return true;
        }
      }
      // Also try matching with all punctuation removed (e.g., "don't" -> "dont")
      const wordNoPunctuation = wordTrimmed.replace(
        INTERNAL_PUNCTUATION_REGEX,
        "",
      );
      if (wordNoPunctuation === normalizedMutedWord) {
        return true;
      }
    }
  }
  return false;
}

export class Preferences {
  constructor(obj, { persist = true } = {}) {
    this.obj = obj;
    this.persist = persist;
  }

  // Note, these methods return a new Preferences object, instead of mutating the existing one.
  unpinFeed(feedUri) {
    const clone = this.clone();
    const savedFeedsPreference = Preferences.getSavedFeedsPreference(clone.obj);
    if (!savedFeedsPreference) {
      throw new Error("Saved feeds preference not found");
    }
    const matchingItem = savedFeedsPreference.items.find(
      (item) => item.value === feedUri,
    );
    if (matchingItem) {
      matchingItem.pinned = false;
    }
    return clone;
  }

  pinFeed(feedUri, type = "feed") {
    const clone = this.clone();
    const savedFeedsPreference = Preferences.getSavedFeedsPreference(clone.obj);
    if (!savedFeedsPreference) {
      throw new Error("Saved feeds preference not found");
    }
    const matchingItem = savedFeedsPreference.items.find(
      (item) => item.value === feedUri,
    );
    if (matchingItem) {
      matchingItem.pinned = true;
    } else {
      savedFeedsPreference.items.push({
        id: generateTid(),
        value: feedUri,
        type,
        pinned: true,
      });
    }
    return clone;
  }

  setPinnedItems(values) {
    const clone = this.clone();
    const savedFeedsPreference = Preferences.getSavedFeedsPreference(clone.obj);
    if (!savedFeedsPreference) {
      throw new Error("Saved feeds preference not found");
    }
    const valueSet = new Set(values);
    for (const item of savedFeedsPreference.items) {
      item.pinned = valueSet.has(item.value);
    }
    const byValue = new Map(
      savedFeedsPreference.items.map((item) => [item.value, item]),
    );
    const reordered = values.map((value) => byValue.get(value)).filter(Boolean);
    const reorderedSet = new Set(reordered);
    const rest = savedFeedsPreference.items.filter(
      (item) => !reorderedSet.has(item),
    );
    savedFeedsPreference.items = [...reordered, ...rest];
    return clone;
  }

  getPinnedFeeds() {
    const savedFeedsPreference = Preferences.getSavedFeedsPreference(this.obj);
    if (!savedFeedsPreference) {
      return [];
    }
    return savedFeedsPreference.items.filter((item) => item.pinned);
  }

  isFeedPinned(feedUri) {
    return this.getPinnedFeeds().some((feed) => feed.value === feedUri);
  }

  isFeedSaved(feedUri) {
    const savedFeedsPreference = Preferences.getSavedFeedsPreference(this.obj);
    if (!savedFeedsPreference) {
      return false;
    }
    return savedFeedsPreference.items.some((item) => item.value === feedUri);
  }

  getLabelerDids() {
    return Preferences.getLabelerDidsFromPreferences(this.obj);
  }

  getInterests() {
    const pref = Preferences.getPreferenceByType(
      this.obj,
      "app.bsky.actor.defs#interestsPref",
    );
    if (!pref) {
      return { tags: [], updatedAt: null };
    }
    return { tags: pref.tags, updatedAt: pref.updatedAt ?? null };
  }

  isSubscribedToLabeler(did) {
    const labelerPreference = Preferences.getLabelerPreference(this.obj);
    if (!labelerPreference) {
      return false;
    }
    return labelerPreference.labelers.some((labeler) => labeler.did === did);
  }

  subscribeLabeler(did) {
    const clone = this.clone();
    let labelerPreference = Preferences.getLabelerPreference(clone.obj);
    if (!labelerPreference) {
      labelerPreference = {
        $type: "app.bsky.actor.defs#labelersPref",
        labelers: [],
      };
      clone.obj.push(labelerPreference);
    }
    if (!labelerPreference.labelers.some((l) => l.did === did)) {
      labelerPreference.labelers.push({ did });
    }
    return clone;
  }

  unsubscribeLabeler(did) {
    const clone = this.clone();
    const labelerPreference = Preferences.getLabelerPreference(clone.obj);
    if (!labelerPreference) {
      return clone;
    }
    labelerPreference.labelers = labelerPreference.labelers.filter(
      (labeler) => labeler.did !== did,
    );
    return clone;
  }

  getContentLabelPref({ label, labelerDid = null }) {
    const contentLabelPrefs = Preferences.getContentLabelPreferences(this.obj);
    const matchingPref = contentLabelPrefs.find((pref) => {
      // Global label preferences have no labelerDid
      if (labelerDid && pref.labelerDid !== labelerDid) {
        return false;
      }
      if (pref.label !== label) {
        return false;
      }
      return true;
    });
    return matchingPref ?? null;
  }

  isAdultContentEnabled() {
    const adultContentPreference = Preferences.getAdultContentPreference(
      this.obj,
    );
    return adultContentPreference?.enabled ?? false;
  }

  setContentLabelPref({ label, visibility, labelerDid }) {
    const clone = this.clone();
    const existingPref = clone.getContentLabelPref({ label, labelerDid });
    if (existingPref) {
      existingPref.visibility = visibility;
    } else {
      clone.obj.push({
        $type: "app.bsky.actor.defs#contentLabelPref",
        label,
        labelerDid,
        visibility,
      });
    }
    return clone;
  }

  getLabelerSettings(labelerDid) {
    const contentLabelPrefs = Preferences.getContentLabelPreferences(this.obj);
    return contentLabelPrefs.filter((pref) => pref.labelerDid === labelerDid);
  }

  getMutedWords() {
    const mutedWordsPreference = Preferences.getMutedWordsPreference(this.obj);
    return mutedWordsPreference ? mutedWordsPreference.items : [];
  }

  addMutedWord({ value, targets, actorTarget, expiresAt }) {
    const clone = this.clone();
    let mutedWordsPreference = Preferences.getMutedWordsPreference(clone.obj);
    if (!mutedWordsPreference) {
      mutedWordsPreference = {
        $type: "app.bsky.actor.defs#mutedWordsPref",
        items: [],
      };
      clone.obj.push(mutedWordsPreference);
    }
    mutedWordsPreference.items.push({
      id: generateTid(),
      value,
      targets,
      actorTarget,
      expiresAt,
    });
    return clone;
  }

  removeMutedWord(wordId) {
    const clone = this.clone();
    const mutedWordsPreference = Preferences.getMutedWordsPreference(clone.obj);
    if (!mutedWordsPreference) {
      return clone;
    }
    mutedWordsPreference.items = mutedWordsPreference.items.filter(
      (item) => item.id !== wordId,
    );
    return clone;
  }

  updateMutedWord(wordId, updatedFields) {
    const clone = this.clone();
    const mutedWordsPreference = Preferences.getMutedWordsPreference(clone.obj);
    if (mutedWordsPreference) {
      mutedWordsPreference.items = mutedWordsPreference.items.map((item) =>
        item.id === wordId ? { ...item, ...updatedFields } : item,
      );
    }
    return clone;
  }

  getPostInteractionSettings() {
    const pref = Preferences.getPostInteractionSettingsPreference(this.obj);
    return {
      threadgateAllowRules: pref?.threadgateAllowRules ?? null,
      postgateEmbeddingRules: pref?.postgateEmbeddingRules?.length
        ? pref.postgateEmbeddingRules
        : null,
    };
  }

  setPostInteractionSettings({ threadgateAllowRules, postgateEmbeddingRules }) {
    const clone = this.clone();
    let pref = Preferences.getPostInteractionSettingsPreference(clone.obj);
    if (!pref) {
      pref = {
        $type: "app.bsky.actor.defs#postInteractionSettingsPref",
      };
      clone.obj.push(pref);
    }
    if (threadgateAllowRules === null) {
      delete pref.threadgateAllowRules;
    } else {
      pref.threadgateAllowRules = threadgateAllowRules;
    }
    if (postgateEmbeddingRules === null) {
      delete pref.postgateEmbeddingRules;
    } else {
      pref.postgateEmbeddingRules = postgateEmbeddingRules;
    }
    return clone;
  }

  getThreadView() {
    const pref = Preferences.getThreadViewPreference(this.obj);
    return pref?.lab_treeViewEnabled === true ? "tree" : "linear";
  }

  setThreadView(view) {
    const clone = this.clone();
    let pref = Preferences.getThreadViewPreference(clone.obj);
    if (!pref) {
      pref = { $type: THREAD_VIEW_PREF_TYPE };
      clone.obj.push(pref);
    }
    // NOTE: LEXICON DEVIATION - lab_treeViewEnabled isn't in the lexicon, but it's what social-app stores
    pref.lab_treeViewEnabled = view === "tree";
    return clone;
  }

  getVerificationBadgesHidden() {
    const pref = Preferences.getVerificationPreference(this.obj);
    return pref?.hideBadges === true;
  }

  setVerificationBadgesHidden(hidden) {
    const clone = this.clone();
    let pref = Preferences.getVerificationPreference(clone.obj);
    if (!pref) {
      pref = { $type: VERIFICATION_PREF_TYPE };
      clone.obj.push(pref);
    }
    pref.hideBadges = hidden;
    return clone;
  }

  hasMutedWord({ text, facets, embed, languages, author }) {
    const mutedWordsPreference = Preferences.getMutedWordsPreference(this.obj);
    if (!mutedWordsPreference) {
      return false;
    }
    const now = new Date().toISOString();
    const activeItems = mutedWordsPreference.items.filter((item) =>
      item.expiresAt ? item.expiresAt > now : true,
    );
    for (const item of activeItems) {
      if (
        item.actorTarget === "exclude-following" &&
        author?.viewer?.following
      ) {
        continue;
      }
      if (item.targets.includes("content")) {
        if (text && textMatchesMutedWord(text, item.value, languages)) {
          return true;
        }
        // Also look at alt text and external links
        if (embed) {
          const embedTextSnippets = getContentTextFromEmbed(embed);
          for (const embedTextSnippet of embedTextSnippets) {
            if (textMatchesMutedWord(embedTextSnippet, item.value, languages)) {
              return true;
            }
          }
        }
      }
      if (item.targets.includes("tag")) {
        const tagFacets = facets ? getTagsFromFacets(facets) : [];
        for (const tagFacet of tagFacets) {
          const tagText = tagFacet.features[0].tag;
          if (textMatchesMutedWord(tagText, item.value, languages)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  postHasMutedWord(post) {
    const text = post?.record?.text ?? null;
    const facets = post?.record?.facets ?? null;
    const embed = post?.record?.embed ?? null;
    const languages = post?.record?.langs ?? [];
    const author = post?.author ?? null;
    return this.hasMutedWord({ text, facets, embed, languages, author });
  }

  quotedPostHasMutedWord(quotedPost) {
    const text = quotedPost?.value?.text ?? null;
    const facets = quotedPost?.value?.facets ?? null;
    const embed = quotedPost?.value?.embed ?? null;
    const languages = quotedPost?.value?.langs ?? [];
    const author = quotedPost?.author ?? null;
    return this.hasMutedWord({ text, facets, embed, languages, author });
  }

  clone() {
    return new Preferences(deepClone(this.obj), { persist: this.persist });
  }

  getFollowingFeedPreference() {
    const followingFeedPreference = this.obj.find(
      (preference) =>
        preference.$type === "app.bsky.actor.defs#feedViewPref" &&
        preference.feed === "home",
    );
    return followingFeedPreference ?? null;
  }

  // Helpers

  static getPreferenceByType(obj, type) {
    return obj.find((preference) => preference.$type === type);
  }

  static getMutedWordsPreference(obj) {
    return Preferences.getPreferenceByType(
      obj,
      "app.bsky.actor.defs#mutedWordsPref",
    );
  }

  static getPostInteractionSettingsPreference(obj) {
    return Preferences.getPreferenceByType(
      obj,
      "app.bsky.actor.defs#postInteractionSettingsPref",
    );
  }

  static getThreadViewPreference(obj) {
    return Preferences.getPreferenceByType(obj, THREAD_VIEW_PREF_TYPE);
  }

  static getVerificationPreference(obj) {
    return Preferences.getPreferenceByType(obj, VERIFICATION_PREF_TYPE);
  }

  static getSavedFeedsPreference(obj) {
    return Preferences.getPreferenceByType(
      obj,
      "app.bsky.actor.defs#savedFeedsPrefV2",
    );
  }

  static getLabelerPreference(obj) {
    return Preferences.getPreferenceByType(
      obj,
      "app.bsky.actor.defs#labelersPref",
    );
  }

  static getAdultContentPreference(obj) {
    return Preferences.getPreferenceByType(
      obj,
      "app.bsky.actor.defs#adultContentPref",
    );
  }

  static getContentLabelPreferences(obj) {
    return obj.filter(
      (pref) => pref.$type === "app.bsky.actor.defs#contentLabelPref",
    );
  }

  static getLabelerDidsFromPreferences(obj) {
    const labelerPreference = Preferences.getLabelerPreference(obj);
    const labelers = labelerPreference ? labelerPreference.labelers : [];
    return labelers.map((labeler) => labeler.did).concat([BSKY_LABELER_DID]);
  }

  static createLoggedOutPreferences() {
    return new Preferences(
      [
        {
          $type: "app.bsky.actor.defs#savedFeedsPrefV2",
          items: [
            {
              id: "3l6ovcmm2vd2j",
              type: getFeedTypeFromUri(LOGGED_OUT_FEED_URI),
              value: LOGGED_OUT_FEED_URI,
              pinned: true,
            },
          ],
        },
      ],
      { persist: false },
    );
  }
}
