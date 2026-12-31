import Foundation

// MARK: - JADOS Tribe & Feed Filters

public enum JadasTribe: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case sweet, salty
    public var id: String { rawValue }
    public var title: String { self == .sweet ? "Sweet" : "Salty" }
    public var subtitle: String { self == .sweet ? "Just A Dash Of Sugar" : "Just A Dash Of Salt" }
    public var badgeLabel: String { self == .sweet ? "Sweet · Sugar" : "Salty · Salt" }
}
public enum SocialFeedFilter: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case forYou = "for_you", sweet, salty, following, circles
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .forYou: "For You"; case .sweet: "Sweet"; case .salty: "Salty"; case .following: "Following"; case .circles: "Circles"
        }
    }
}
public enum SocialMediaType: String, Sendable, Hashable, Codable, CaseIterable { case photo, video, recipe, routine, tip }
// MARK: - Flex Chips (all opt-in, default OFF)
public struct SocialFlexChipsConfig: Sendable, Hashable, Codable {
    public var showWeightMilestone, showMealCost, showStreak: Bool
    public init(showWeightMilestone: Bool = false, showMealCost: Bool = false, showStreak: Bool = false) {
        (self.showWeightMilestone, self.showMealCost, self.showStreak) = (showWeightMilestone, showMealCost, showStreak)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        showWeightMilestone = try c.decodeFirstPresent("weight_milestone", "showWeightMilestone", "show_weight_milestone") ?? false
        showMealCost = try c.decodeFirstPresent("avg_meal_cost", "showMealCost", "show_meal_cost") ?? false
        showStreak = try c.decodeFirstPresent("active_streak", "showStreak", "show_streak") ?? false
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("weight_milestone", showWeightMilestone), .set("avg_meal_cost", showMealCost), .set("active_streak", showStreak))
    }
}
public struct VerifiedFlexChip: Sendable, Hashable, Codable, Identifiable {
    public var kind, label: String
    public var displayValue, windowLabel, asOf: String?
    public var verified: Bool
    public var id: String { "\(kind):\(label):\(displayValue ?? "")" }
    public var formattedBadge: String { displayValue.flatMap(\.nilIfEmpty).map { "\(label) · \($0)" } ?? label }
    public init(kind: String, label: String, displayValue: String? = nil, windowLabel: String? = nil,
                asOf: String? = nil, verified: Bool = true) {
        (self.kind, self.label, self.displayValue) = (kind, label, displayValue)
        (self.windowLabel, self.asOf, self.verified) = (windowLabel, asOf, verified)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (kind, label) = try (c.decodeFirstPresent("metric", "kind") ?? "badge", c.req("label"))
        displayValue = try c.decodeFirstPresent("displayValue", "display_value")
        windowLabel = try c.decodeFirstPresent("windowLabel", "window_label")
        (asOf, verified) = try (c.decodeFirstPresent("asOf", "as_of"), c.opt("verified") ?? true)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("metric", kind), .set("label", label),
                    .opt("displayValue", displayValue), .opt("windowLabel", windowLabel), .opt("asOf", asOf))
    }
}
// MARK: - Circles
public struct SocialCircle: Sendable, Hashable, Codable, Identifiable {
    public var id, name: String
    public var slug, description, city: String?
    public var tribe: JadasTribe?
    public var memberCount: Int
    public var isMember: Bool
    public init(id: String, slug: String? = nil, name: String, description: String? = nil,
                tribe: JadasTribe? = nil, city: String? = nil, memberCount: Int = 0, isMember: Bool = false) {
        (self.id, self.slug, self.name, self.description) = (id, slug, name, description)
        (self.tribe, self.city, self.memberCount, self.isMember) = (tribe, city, memberCount, isMember)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (id, slug, name, description, tribe, city) = try (
            c.req("id"), c.opt("slug"), c.req("name"), c.opt("description"), c.opt("tribe"), c.opt("city")
        )
        memberCount = try c.decodeFirstPresent("memberCount", "member_count") ?? 0
        isMember = try c.decodeFirstPresent("joined", "isMember", "is_member") ?? false
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("id", id), .opt("slug", slug), .set("name", name), .opt("description", description),
                    .opt("tribe", tribe), .opt("city", city), .set("memberCount", memberCount), .set("joined", isMember))
    }
}
public struct SocialCirclesResponse: Sendable, Hashable, Codable {
    public var circles: [SocialCircle]
    public init(circles: [SocialCircle]) { self.circles = circles }
}
public struct SocialCircleResponse: Sendable, Hashable, Codable {
    public var circle: SocialCircle
    public init(circle: SocialCircle) { self.circle = circle }
}
public struct SocialCircleActionDTO: Sendable, Hashable, Codable {
    public var circleId: String
    public var join: Bool
    public init(circleId: String, join: Bool) { (self.circleId, self.join) = (circleId, join) }
}
// MARK: - Social Profile
public struct SocialProfilePublic: Sendable, Hashable, Codable, Identifiable {
    public var publicProfileId, handle, displayName, bio: String
    public var tribe: JadasTribe
    public var city: String?
    public var followerCount, followingCount: Int
    public var isFollowing: Bool?
    public var badges: [VerifiedFlexChip]
    public var id: String { publicProfileId }
    public init(publicProfileId: String, handle: String, displayName: String = "", bio: String = "",
                tribe: JadasTribe = .sweet, city: String? = nil, followerCount: Int = 0,
                followingCount: Int = 0, isFollowing: Bool? = nil, badges: [VerifiedFlexChip] = []) {
        (self.publicProfileId, self.handle, self.displayName, self.bio) = (publicProfileId, handle, displayName, bio)
        (self.tribe, self.city, self.followerCount, self.followingCount) = (tribe, city, followerCount, followingCount)
        (self.isFollowing, self.badges) = (isFollowing, badges)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        publicProfileId = try c.decodeFirstPresent("publicProfileId", "public_profile_id", "id") ?? ""
        handle = try c.opt("handle") ?? "member"
        displayName = try c.decodeFirstPresent("displayName", "display_name") ?? handle
        (bio, tribe, city) = try (c.opt("bio") ?? "", c.opt("tribe") ?? .sweet, c.opt("city"))
        followerCount = try c.decodeFirstPresent("followerCount", "follower_count", "followersCount", "followers_count") ?? 0
        followingCount = try c.decodeFirstPresent("followingCount", "following_count") ?? 0
        (isFollowing, badges) = try (c.decodeFirstPresent("isFollowing", "is_following"), c.opt("badges") ?? [])
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("publicProfileId", publicProfileId), .set("handle", handle), .set("displayName", displayName),
                    .set("bio", bio), .set("tribe", tribe), .opt("city", city), .set("followerCount", followerCount),
                    .set("followingCount", followingCount), .opt("isFollowing", isFollowing), .set("badges", badges))
    }
}
public struct SocialProfile: Sendable, Hashable, Codable, Identifiable {
    public var id, userId, handle: String
    public var hasProfile, socialOptedIn, isAdult, isFollowing: Bool
    public var displayName, bio, city, avatarUrl, birthDate: String?
    public var tribe: JadasTribe
    public var flexChips: SocialFlexChipsConfig
    public var verifiedFlexChips: [VerifiedFlexChip]
    public var followersCount, followingCount, postsCount: Int
    public var circles: [SocialCircle]
    public init(id: String, userId: String? = nil, hasProfile: Bool = true, socialOptedIn: Bool = true,
                handle: String, displayName: String? = nil, bio: String? = nil, city: String? = nil,
                tribe: JadasTribe = .sweet, avatarUrl: String? = nil, isAdult: Bool = false, birthDate: String? = nil,
                flexChips: SocialFlexChipsConfig = .init(), verifiedFlexChips: [VerifiedFlexChip] = [],
                followersCount: Int = 0, followingCount: Int = 0, postsCount: Int = 0,
                isFollowing: Bool = false, circles: [SocialCircle] = []) {
        (self.id, self.userId, self.hasProfile, self.socialOptedIn) = (id, userId ?? id, hasProfile, socialOptedIn)
        (self.handle, self.displayName, self.bio, self.city, self.tribe) = (handle, displayName, bio, city, tribe)
        (self.avatarUrl, self.isAdult, self.birthDate) = (avatarUrl, isAdult, birthDate)
        (self.flexChips, self.verifiedFlexChips) = (flexChips, verifiedFlexChips)
        (self.followersCount, self.followingCount, self.postsCount) = (followersCount, followingCount, postsCount)
        (self.isFollowing, self.circles) = (isFollowing, circles)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        let nested: SocialProfilePublic? = try c.opt("profile")
        let envAdult: Bool? = try c.decodeFirstPresent("adultVerified", "adult_verified")
        let envHas: Bool? = try c.decodeFirstPresent("hasProfile", "has_profile")
        let envOpt: Bool? = try c.decodeFirstPresent("socialOptedIn", "social_opted_in")
        let uid: String? = try c.decodeFirstPresent("userId", "user_id")
        let flatId: String? = try c.decodeFirstPresent("publicProfileId", "public_profile_id", "id")
        (id, userId) = (nested?.publicProfileId ?? flatId ?? uid ?? "", uid ?? nested?.publicProfileId ?? flatId ?? "")
        handle = try nested?.handle ?? c.opt("handle") ?? ""
        (hasProfile, socialOptedIn) = (envHas ?? (nested != nil || !handle.isEmpty), envOpt ?? envHas ?? (nested != nil || !handle.isEmpty))
        displayName = try nested?.displayName ?? c.decodeFirstPresent("displayName", "display_name")
        (bio, city) = try (nested?.bio ?? c.opt("bio"), nested?.city ?? c.opt("city"))
        tribe = try nested?.tribe ?? c.opt("tribe") ?? .sweet
        avatarUrl = try c.decodeFirstPresent("avatarUrl", "avatar_url")
        isAdult = try envAdult ?? c.decodeFirstPresent("isAdult", "is_adult", "ageVerified", "age_verified") ?? false
        birthDate = try c.decodeFirstPresent("birthDate", "birth_date")
        flexChips = try c.opt("consents") ?? c.decodeFirstPresent("flexChips", "flex_chips", "flexChipsConfig") ?? .init()
        let envBadges: [VerifiedFlexChip]? = try c.opt("badges")
        verifiedFlexChips = try envBadges ?? nested?.badges ?? c.decodeFirstPresent("verifiedFlexChips", "verified_flex_chips") ?? []
        followersCount = try nested?.followerCount
            ?? c.decodeFirstPresent("followersCount", "followers_count", "followerCount", "follower_count") ?? 0
        followingCount = try nested?.followingCount ?? c.decodeFirstPresent("followingCount", "following_count") ?? 0
        postsCount = try c.decodeFirstPresent("postsCount", "posts_count") ?? 0
        isFollowing = try nested?.isFollowing ?? c.decodeFirstPresent("isFollowing", "is_following") ?? false
        circles = try c.opt("circles") ?? []
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("id", id), .set("userId", userId), .set("hasProfile", hasProfile),
                    .set("socialOptedIn", socialOptedIn), .set("handle", handle), .opt("displayName", displayName),
                    .opt("bio", bio), .opt("city", city), .set("tribe", tribe), .opt("avatarUrl", avatarUrl),
                    .set("isAdult", isAdult), .opt("birthDate", birthDate), .set("consents", flexChips),
                    .set("badges", verifiedFlexChips), .set("followersCount", followersCount),
                    .set("followingCount", followingCount), .set("postsCount", postsCount),
                    .set("isFollowing", isFollowing), .set("circles", circles))
    }
}
public struct SocialPublicProfileResponse: Sendable, Hashable, Codable {
    public var profile: SocialProfilePublic
    public var posts: [SocialPost]
    public init(profile: SocialProfilePublic, posts: [SocialPost] = []) { (self.profile, self.posts) = (profile, posts) }
}
public struct SocialProfileUpdateDTO: Sendable, Hashable, Codable {
    public var handle, displayName, bio: String
    public var tribe: JadasTribe
    public var city, birthDate: String?
    public var consents: SocialFlexChipsConfig
    public init(handle: String, displayName: String, bio: String = "", tribe: JadasTribe,
                city: String? = nil, birthDate: String? = nil, consents: SocialFlexChipsConfig = .init()) {
        self.handle = Self.sanitizeHandle(handle)
        (self.displayName, self.bio) = (displayName.trimmedNonEmpty(max: 50) ?? self.handle, bio.trimmed(max: 240))
        (self.tribe, self.city, self.birthDate, self.consents) = (tribe, city?.trimmedNonEmpty(), birthDate, consents)
    }
    public static func sanitizeHandle(_ raw: String) -> String {
        let lower = raw.trimmed().lowercased().replacingOccurrences(of: "@", with: "")
        return String(String(lower.map { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "_" ? $0 : "_" }).prefix(24))
    }
}

// MARK: - Feed & Posts
public struct SocialRecipeIngredient: Sendable, Hashable, Codable {
    public var name: String
    public var grams: Double?
    public init(name: String, grams: Double? = nil) { (self.name, self.grams) = (name, grams) }
    public init(from decoder: Decoder) throws {
        if let str = try? decoder.singleValueContainer().decode(String.self) { (name, grams) = (str, nil); return }
        let c = try decoder.anyContainer()
        (name, grams) = try (c.req("name"), c.opt("grams"))
    }
}
public struct SocialRecipeCredit: Sendable, Hashable, Codable {
    public var name: String
    public var url: String?
    public init(name: String, url: String? = nil) { (self.name, self.url) = (name, url) }
}
public struct SocialRecipeSummary: Sendable, Hashable, Codable {
    public var title: String
    /// For one serving. The ingredients are for all `servings`.
    public var kcal, proteinG, carbsG, fatG: Double?
    public var ingredients: [SocialRecipeIngredient]
    public var servings: Int
    public var steps: [String]
    public var credit: SocialRecipeCredit?
    public var kcalPerServing: Double? { get { kcal } set { kcal = newValue } }
    public init(title: String, kcal: Double? = nil, proteinG: Double? = nil, carbsG: Double? = nil,
                fatG: Double? = nil, ingredients: [SocialRecipeIngredient] = [], servings: Int = 1, steps: [String] = [],
                credit: SocialRecipeCredit? = nil) {
        (self.title, self.kcal, self.proteinG, self.carbsG, self.fatG) = (title, kcal, proteinG, carbsG, fatG)
        (self.ingredients, self.servings, self.steps, self.credit) = (ingredients, max(1, servings), steps, credit)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (title, kcal) = try (c.req("title"), c.decodeFirstPresent("kcal", "kcalPerServing", "kcal_per_serving"))
        proteinG = try c.decodeFirstPresent("proteinG", "protein_g")
        carbsG = try c.decodeFirstPresent("carbsG", "carbs_g")
        fatG = try c.decodeFirstPresent("fatG", "fat_g")
        (ingredients, steps) = try (c.opt("ingredients") ?? [], c.opt("steps") ?? [])
        let count: Int? = try c.opt("servings")
        servings = max(1, count ?? 1)
        credit = try c.opt("credit")
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("title", title), .opt("kcal", kcal), .opt("proteinG", proteinG), .opt("carbsG", carbsG), .opt("fatG", fatG))
        if !ingredients.isEmpty { try c.encode(ingredients, forKey: "ingredients") }
        if servings > 1 { try c.encode(servings, forKey: "servings") }
        if !steps.isEmpty { try c.encode(steps, forKey: "steps") }
        try c.encodeIfPresent(credit, forKey: "credit")
    }
}
public struct SocialPost: Sendable, Hashable, Codable, Identifiable {
    public var id, authorId, authorHandle, caption, mediaUrl, createdAt: String
    public var authorDisplayName, authorAvatarUrl, city, thumbnailUrl, mimeType: String?
    public var tribe: JadasTribe
    public var mediaType: SocialMediaType
    public var durationSec, spectrumScore: Double?
    public var tags: [String]
    public var mealCostCents: Int?
    public var recipe: SocialRecipeSummary?
    public var flexChips: [VerifiedFlexChip]
    public var likesCount, commentsCount, savesCount: Int
    public var isLiked, isSaved, isFollowingAuthor: Bool
    public init(id: String, authorId: String, authorHandle: String, authorDisplayName: String? = nil,
                authorAvatarUrl: String? = nil, tribe: JadasTribe, city: String? = nil, caption: String,
                mediaType: SocialMediaType, mediaUrl: String, thumbnailUrl: String? = nil, mimeType: String? = nil,
                durationSec: Double? = nil, tags: [String] = [], mealCostCents: Int? = nil,
                recipe: SocialRecipeSummary? = nil, flexChips: [VerifiedFlexChip] = [], spectrumScore: Double? = nil,
                likesCount: Int = 0, commentsCount: Int = 0, savesCount: Int = 0,
                isLiked: Bool = false, isSaved: Bool = false, isFollowingAuthor: Bool = false, createdAt: String = "") {
        (self.id, self.authorId, self.authorHandle, self.authorDisplayName) = (id, authorId, authorHandle, authorDisplayName)
        (self.authorAvatarUrl, self.tribe, self.city, self.caption) = (authorAvatarUrl, tribe, city, caption)
        (self.mediaType, self.mediaUrl, self.thumbnailUrl, self.mimeType) = (mediaType, mediaUrl, thumbnailUrl, mimeType)
        (self.durationSec, self.tags, self.mealCostCents, self.recipe) = (durationSec, tags, mealCostCents, recipe)
        (self.flexChips, self.spectrumScore) = (flexChips, spectrumScore)
        (self.likesCount, self.commentsCount, self.savesCount) = (likesCount, commentsCount, savesCount)
        (self.isLiked, self.isSaved, self.isFollowingAuthor, self.createdAt) = (isLiked, isSaved, isFollowingAuthor, createdAt)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        let author: SocialProfilePublic? = try c.opt("author")
        id = try c.req("id")
        authorId = try author?.publicProfileId ?? c.decodeFirstPresent("authorId", "author_id") ?? ""
        authorHandle = try author?.handle ?? c.decodeFirstPresent("authorHandle", "author_handle") ?? "member"
        authorDisplayName = try author?.displayName ?? c.decodeFirstPresent("authorDisplayName", "author_display_name")
        authorAvatarUrl = try c.decodeFirstPresent("authorAvatarUrl", "author_avatar_url")
        (tribe, city, caption) = try (c.opt("tribe") ?? author?.tribe ?? .sweet, c.opt("city") ?? author?.city, c.opt("caption") ?? "")
        mediaType = try c.decodeFirstPresent("kind", "mediaType", "media_type") ?? .photo
        mediaUrl = try c.decodeFirstPresent("mediaUrl", "media_url") ?? ""
        thumbnailUrl = try c.decodeFirstPresent("posterUrl", "poster_url", "thumbnailUrl", "thumbnail_url")
        mimeType = try c.decodeFirstPresent("mimeType", "mime_type")
        (durationSec, tags) = try (c.decodeFirstPresent("durationSec", "duration_sec"), c.opt("tags") ?? [])
        mealCostCents = try c.decodeFirstPresent("mealCostCents", "meal_cost_cents")
        recipe = try c.decodeFirstPresent("recipePayload", "recipe_payload", "recipe")
        flexChips = try author?.badges ?? c.decodeFirstPresent("flexChips", "flex_chips", "badges") ?? []
        spectrumScore = try c.decodeFirstPresent("spectrumScore", "spectrum_score")
        likesCount = try c.decodeFirstPresent("likeCount", "likesCount", "likes_count") ?? 0
        commentsCount = try c.decodeFirstPresent("commentCount", "commentsCount", "comments_count") ?? 0
        savesCount = try c.decodeFirstPresent("saveCount", "savesCount", "saves_count") ?? 0
        isLiked = try c.decodeFirstPresent("viewerLiked", "isLiked", "is_liked", "liked") ?? false
        isSaved = try c.decodeFirstPresent("viewerSaved", "isSaved", "is_saved", "saved") ?? false
        isFollowingAuthor = try author?.isFollowing
            ?? c.decodeFirstPresent("isFollowingAuthor", "is_following_author", "isFollowing") ?? false
        createdAt = try c.decodeFirstPresent("createdAt", "created_at") ?? ""
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("id", id), .set("authorId", authorId), .set("authorHandle", authorHandle),
                    .opt("authorDisplayName", authorDisplayName), .opt("authorAvatarUrl", authorAvatarUrl),
                    .set("tribe", tribe), .opt("city", city), .set("caption", caption), .set("kind", mediaType),
                    .set("mediaUrl", mediaUrl), .opt("posterUrl", thumbnailUrl), .opt("mimeType", mimeType),
                    .opt("durationSec", durationSec), .set("tags", tags), .opt("mealCostCents", mealCostCents),
                    .opt("recipePayload", recipe), .set("badges", flexChips), .opt("spectrumScore", spectrumScore),
                    .set("likeCount", likesCount), .set("commentCount", commentsCount), .set("saveCount", savesCount),
                    .set("viewerLiked", isLiked), .set("viewerSaved", isSaved),
                    .set("isFollowingAuthor", isFollowingAuthor), .set("createdAt", createdAt))
    }
    public var formattedCost: String? { mealCostCents.flatMap { $0 >= 0 ? String(format: "$%.2f", Double($0) / 100.0) : nil } }
}
public struct SocialFeedResponse: Sendable, Hashable, Codable {
    public var posts: [SocialPost]
    public var nextCursor: String?
    public var totalEligible: Int?
    public init(posts: [SocialPost], nextCursor: String? = nil, totalEligible: Int? = nil) {
        (self.posts, self.nextCursor, self.totalEligible) = (posts, nextCursor, totalEligible)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        posts = try c.decodeFirstPresent("items", "posts") ?? []
        nextCursor = try c.decodeFirstPresent("nextCursor", "next_cursor")
        totalEligible = try c.decodeFirstPresent("totalEligible", "total_eligible")
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("items", posts), .opt("nextCursor", nextCursor), .opt("totalEligible", totalEligible))
    }
}
public struct SocialPostEnvelope: Sendable, Hashable, Codable {
    public var post: SocialPost
    public init(post: SocialPost) { self.post = post }
}
// MARK: - Media Upload & Post Creation
public struct SocialUploadURLRequest: Sendable, Hashable, Codable {
    public var mimeType: String
    public var byteLength: Int
    public var durationSec: Double?
    public init(mimeType: String, byteLength: Int, durationSec: Double? = nil) {
        (self.mimeType, self.byteLength, self.durationSec) = (mimeType, byteLength, durationSec)
    }
}
public struct SocialUploadURLResponse: Sendable, Hashable, Codable {
    public var bucket, token: String?
    public var path, signedUrl: String
    public var headers: [String: String]?
    public var uploadUrl: String { signedUrl }
    public var storagePath: String { path }
    public init(bucket: String? = nil, path: String, signedUrl: String,
                token: String? = nil, headers: [String: String]? = nil) {
        (self.bucket, self.path, self.signedUrl, self.token, self.headers) = (bucket, path, signedUrl, token, headers)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (bucket, token, headers) = try (c.opt("bucket"), c.opt("token"), c.opt("headers"))
        path = try c.decodeFirstRequired("path", "storagePath", "storage_path")
        signedUrl = try c.decodeFirstRequired("signedUrl", "signed_url", "uploadUrl", "upload_url")
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.opt("bucket", bucket), .set("path", path), .set("signedUrl", signedUrl),
                    .opt("token", token), .opt("headers", headers))
    }
}
public struct SocialPostCreateDTO: Sendable, Hashable, Codable {
    public var kind: SocialMediaType
    public var caption: String
    public var mediaPath, posterPath, mimeType, city: String?
    public var durationSec: Double?
    public var previewFramesBase64: [String]?
    public var tribe: JadasTribe
    public var tags: [String]
    public var recipePayload: SocialRecipeSummary?
    public var mealCostCents: Int?
    public init(kind: SocialMediaType, caption: String, mediaPath: String? = nil, posterPath: String? = nil,
                mimeType: String? = nil, durationSec: Double? = nil, previewFramesBase64: [String]? = nil,
                tribe: JadasTribe, city: String? = nil, tags: [String] = [],
                recipePayload: SocialRecipeSummary? = nil, mealCostCents: Int? = nil) {
        (self.kind, self.caption, self.mediaPath, self.posterPath) = (kind, caption, mediaPath, posterPath)
        (self.mimeType, self.durationSec, self.previewFramesBase64) = (mimeType, durationSec, previewFramesBase64)
        (self.tribe, self.city, self.tags) = (tribe, city?.trimmedNonEmpty(), tags)
        (self.recipePayload, self.mealCostCents) = (recipePayload, mealCostCents)
    }
}
// MARK: - Interactions & Comments
public enum SocialInteractionAction: String, Sendable, Hashable, Codable {
    case like, unlike, saveRecipe = "save_recipe", follow, unfollow
    case notInterested = "not_interested", block, report, watchEvent = "watch_event"
}
public struct SocialInteractionRequest: Sendable, Hashable, Codable {
    public var action: SocialInteractionAction
    public var reason: String?
    public var watchMs: Int?
    public var completed: Bool?
    public init(action: SocialInteractionAction, reason: String? = nil, watchMs: Int? = nil, completed: Bool? = nil) {
        (self.action, self.reason, self.watchMs, self.completed) = (action, reason, watchMs, completed)
    }
}
public struct SocialInteractionResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var action, blockedProfileId: String?
    public var isLiked, isSaved, isFollowing: Bool?
    public init(ok: Bool = true, action: String? = nil, isLiked: Bool? = nil,
                isSaved: Bool? = nil, isFollowing: Bool? = nil, blockedProfileId: String? = nil) {
        (self.ok, self.action, self.isLiked, self.isSaved) = (ok, action, isLiked, isSaved)
        (self.isFollowing, self.blockedProfileId) = (isFollowing, blockedProfileId)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (ok, action) = try (c.opt("ok") ?? true, c.opt("action"))
        isLiked = try c.decodeFirstPresent("liked", "isLiked", "is_liked")
        isSaved = try c.decodeFirstPresent("saved", "isSaved", "is_saved")
        isFollowing = try c.decodeFirstPresent("following", "isFollowing", "is_following")
        blockedProfileId = try c.decodeFirstPresent("blockedProfileId", "blocked_profile_id")
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("ok", ok), .opt("action", action), .opt("liked", isLiked),
                    .opt("saved", isSaved), .opt("following", isFollowing), .opt("blockedProfileId", blockedProfileId))
    }
}
public struct SocialComment: Sendable, Hashable, Codable, Identifiable {
    public var id, authorHandle, body, createdAt: String
    public var postId, authorId, authorDisplayName: String?
    public var tribe: JadasTribe?
    public var spectrumScore: Double?
    private struct CommentAuthor: Codable { var publicProfileId, handle, displayName: String?; var tribe: JadasTribe? }
    public init(id: String, postId: String? = nil, authorId: String? = nil, authorHandle: String,
                authorDisplayName: String? = nil, tribe: JadasTribe? = nil, body: String,
                spectrumScore: Double? = nil, createdAt: String = "") {
        (self.id, self.postId, self.authorId, self.authorHandle) = (id, postId, authorId, authorHandle)
        (self.authorDisplayName, self.tribe, self.body) = (authorDisplayName, tribe, body)
        (self.spectrumScore, self.createdAt) = (spectrumScore, createdAt)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        let author: CommentAuthor? = try c.opt("author")
        (id, postId) = try (c.req("id"), c.decodeFirstPresent("postId", "post_id"))
        authorId = try author?.publicProfileId ?? c.decodeFirstPresent("authorId", "author_id")
        authorHandle = try author?.handle ?? c.decodeFirstPresent("authorHandle", "author_handle") ?? "member"
        authorDisplayName = try author?.displayName ?? c.decodeFirstPresent("authorDisplayName", "author_display_name")
        tribe = try author?.tribe ?? c.opt("tribe")
        body = try c.decodeFirstPresent("body", "text", "content") ?? ""
        spectrumScore = try c.decodeFirstPresent("spectrumScore", "spectrum_score")
        createdAt = try c.decodeFirstPresent("createdAt", "created_at") ?? ""
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("id", id), .opt("postId", postId), .opt("authorId", authorId), .set("authorHandle", authorHandle),
                    .opt("authorDisplayName", authorDisplayName), .opt("tribe", tribe), .set("body", body),
                    .opt("spectrumScore", spectrumScore), .set("createdAt", createdAt))
    }
}
public struct SocialCommentsResponse: Sendable, Hashable, Codable {
    public var items: [SocialComment]
    public init(items: [SocialComment]) { self.items = items }
    public init(from decoder: Decoder) throws { items = try decoder.anyContainer().decodeFirstPresent("items", "comments") ?? [] }
    public func encode(to encoder: Encoder) throws { var c = encoder.anyContainer(); try c.encode(items, forKey: "items") }
}
public struct SocialCommentEnvelope: Sendable, Hashable, Codable {
    public var comment: SocialComment
    public init(comment: SocialComment) { self.comment = comment }
}
public struct SocialCommentCreateDTO: Sendable, Hashable, Codable {
    public var body: String
    public init(body: String) { self.body = body }
}
// MARK: - Direct Messages
public struct SocialMessage: Sendable, Hashable, Codable, Identifiable {
    public var id, body, createdAt: String
    public var conversationId, senderProfileId, senderHandle, senderDisplayName, sharedPostId: String?
    public var spectrumScore: Double?
    public var threadId: String? { conversationId }
    public var senderId: String? { senderProfileId }
    public init(id: String, conversationId: String? = nil, senderProfileId: String? = nil,
                senderHandle: String? = nil, senderDisplayName: String? = nil, body: String,
                sharedPostId: String? = nil, spectrumScore: Double? = nil, createdAt: String = "") {
        (self.id, self.conversationId, self.senderProfileId) = (id, conversationId, senderProfileId)
        (self.senderHandle, self.senderDisplayName, self.body) = (senderHandle, senderDisplayName, body)
        (self.sharedPostId, self.spectrumScore, self.createdAt) = (sharedPostId, spectrumScore, createdAt)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        id = try c.req("id")
        conversationId = try c.decodeFirstPresent("conversationId", "conversation_id", "threadId", "thread_id")
        senderProfileId = try c.decodeFirstPresent("senderProfileId", "sender_profile_id", "senderId", "sender_id")
        senderHandle = try c.decodeFirstPresent("senderHandle", "sender_handle")
        senderDisplayName = try c.decodeFirstPresent("senderDisplayName", "sender_display_name")
        body = try c.decodeFirstPresent("body", "text", "content") ?? ""
        sharedPostId = try c.decodeFirstPresent("sharedPostId", "shared_post_id")
        spectrumScore = try c.decodeFirstPresent("spectrumScore", "spectrum_score")
        createdAt = try c.decodeFirstPresent("createdAt", "created_at") ?? ""
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("id", id), .opt("conversationId", conversationId), .opt("senderProfileId", senderProfileId),
                    .opt("senderHandle", senderHandle), .opt("senderDisplayName", senderDisplayName), .set("body", body),
                    .opt("sharedPostId", sharedPostId), .opt("spectrumScore", spectrumScore), .set("createdAt", createdAt))
    }
}
public struct SocialMessageThread: Sendable, Hashable, Codable, Identifiable {
    public var conversationId, peerId, peerHandle: String
    public var peer: SocialProfilePublic?
    public var peerDisplayName, lastMessage, updatedAt: String?
    public var peerTribe: JadasTribe?
    public var lastMessageView: SocialMessage?
    public var id: String { conversationId }
    public init(conversationId: String, peer: SocialProfilePublic? = nil, peerId: String? = nil,
                peerHandle: String? = nil, peerDisplayName: String? = nil, peerTribe: JadasTribe? = nil,
                lastMessage: String? = nil, lastMessageView: SocialMessage? = nil, updatedAt: String? = nil) {
        (self.conversationId, self.peer) = (conversationId, peer)
        (self.peerId, self.peerHandle) = (peerId ?? peer?.publicProfileId ?? "", peerHandle ?? peer?.handle ?? "member")
        (self.peerDisplayName, self.peerTribe) = (peerDisplayName ?? peer?.displayName, peerTribe ?? peer?.tribe)
        (self.lastMessage, self.lastMessageView, self.updatedAt) = (lastMessage ?? lastMessageView?.body, lastMessageView, updatedAt)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        conversationId = try c.decodeFirstRequired("conversationId", "conversation_id", "id")
        peer = try c.opt("peer")
        peerId = try peer?.publicProfileId ?? c.decodeFirstPresent("peerId", "peer_id") ?? ""
        peerHandle = try peer?.handle ?? c.decodeFirstPresent("peerHandle", "peer_handle") ?? "member"
        peerDisplayName = try peer?.displayName ?? c.decodeFirstPresent("peerDisplayName", "peer_display_name")
        peerTribe = try peer?.tribe ?? c.decodeFirstPresent("peerTribe", "peer_tribe")
        if let msg = c.decodeFirstMatching(SocialMessage.self, "lastMessage", "last_message") {
            (lastMessageView, lastMessage) = (msg, msg.body)
        } else { lastMessage = try c.decodeFirstPresent("lastMessage", "last_message") }
        updatedAt = try c.decodeFirstPresent("updatedAt", "updated_at")
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("conversationId", conversationId), .opt("peer", peer), .opt("updatedAt", updatedAt))
        if peer == nil {
            try c.write(.set("peerId", peerId), .set("peerHandle", peerHandle),
                        .opt("peerDisplayName", peerDisplayName), .opt("peerTribe", peerTribe))
        }
        if let lastMessageView { try c.encode(lastMessageView, forKey: "lastMessage") }
        else { try c.encodeIfPresent(lastMessage, forKey: "lastMessage") }
    }
}
public struct SocialMessagesResponse: Sendable, Hashable, Codable {
    public var conversations: [SocialMessageThread]
    public var conversationId: String?
    public var messages: [SocialMessage]
    public var threads: [SocialMessageThread] { conversations }
    public init(conversations: [SocialMessageThread] = [], conversationId: String? = nil, messages: [SocialMessage] = []) {
        (self.conversations, self.conversationId, self.messages) = (conversations, conversationId, messages)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        conversations = try c.decodeFirstPresent("conversations", "threads") ?? []
        (conversationId, messages) = try (c.decodeFirstPresent("conversationId", "conversation_id"), c.opt("messages") ?? [])
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("conversations", conversations), .opt("conversationId", conversationId), .set("messages", messages))
    }
}
public struct SocialMessageEnvelope: Sendable, Hashable, Codable {
    public var message: SocialMessage
    public init(message: SocialMessage) { self.message = message }
}
public struct SocialMessageSendDTO: Sendable, Hashable, Codable {
    public var conversationId, recipientProfileId, recipientHandle, sharedPostId: String?
    public var body: String
    public init(conversationId: String? = nil, recipientProfileId: String? = nil,
                recipientHandle: String? = nil, body: String, sharedPostId: String? = nil) {
        (self.conversationId, self.recipientProfileId) = (conversationId, recipientProfileId)
        self.recipientHandle = recipientHandle.map(SocialProfileUpdateDTO.sanitizeHandle)?.nilIfEmpty
        (self.body, self.sharedPostId) = (body, sharedPostId)
    }
}
