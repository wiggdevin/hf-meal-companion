import Foundation

// MARK: - JADOS Tribe & Feed Filters

/// JADOS identity tribe: Sweet (Just A Dash Of Sugar) vs Salty (Just A Dash Of Salt).
public enum JadasTribe: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case sweet
    case salty

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .sweet: "Sweet"
        case .salty: "Salty"
        }
    }

    public var subtitle: String {
        switch self {
        case .sweet: "Just A Dash Of Sugar"
        case .salty: "Just A Dash Of Salt"
        }
    }

    public var badgeLabel: String {
        switch self {
        case .sweet: "Sweet · Sugar"
        case .salty: "Salty · Salt"
        }
    }
}

public enum SocialFeedFilter: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case forYou = "for_you"
    case sweet
    case salty
    case following
    case circles

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .forYou: "For You"
        case .sweet: "Sweet"
        case .salty: "Salty"
        case .following: "Following"
        case .circles: "Circles"
        }
    }
}

/// Post media/content kind matching `PostKind` in `lib/social/types.ts`.
public enum SocialMediaType: String, Sendable, Hashable, Codable, CaseIterable {
    case photo
    case video
    case recipe
    case routine
    case tip
}

// MARK: - Flex Chips (all opt-in, default OFF)

/// Granular opt-in metric consent flags matching `social_metric_consents` (`weight_milestone`, `avg_meal_cost`, `active_streak`).
public struct SocialFlexChipsConfig: Sendable, Hashable, Codable {
    public var showWeightMilestone: Bool
    public var showMealCost: Bool
    public var showStreak: Bool

    private enum CodingKeys: String, CodingKey {
        case weight_milestone
        case avg_meal_cost
        case active_streak
        case showWeightMilestone, showMealCost, showStreak
        case show_weight_milestone, show_meal_cost, show_streak
    }

    public init(showWeightMilestone: Bool = false, showMealCost: Bool = false, showStreak: Bool = false) {
        self.showWeightMilestone = showWeightMilestone
        self.showMealCost = showMealCost
        self.showStreak = showStreak
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        showWeightMilestone = try c.decodeIfPresent(Bool.self, forKey: .weight_milestone)
            ?? c.decodeIfPresent(Bool.self, forKey: .showWeightMilestone)
            ?? c.decodeIfPresent(Bool.self, forKey: .show_weight_milestone)
            ?? false
        showMealCost = try c.decodeIfPresent(Bool.self, forKey: .avg_meal_cost)
            ?? c.decodeIfPresent(Bool.self, forKey: .showMealCost)
            ?? c.decodeIfPresent(Bool.self, forKey: .show_meal_cost)
            ?? false
        showStreak = try c.decodeIfPresent(Bool.self, forKey: .active_streak)
            ?? c.decodeIfPresent(Bool.self, forKey: .showStreak)
            ?? c.decodeIfPresent(Bool.self, forKey: .show_streak)
            ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(showWeightMilestone, forKey: .weight_milestone)
        try c.encode(showMealCost, forKey: .avg_meal_cost)
        try c.encode(showStreak, forKey: .active_streak)
    }
}

/// Verified server-computed achievement chip (`FlexChip` in `lib/social/types.ts`).
public struct VerifiedFlexChip: Sendable, Hashable, Codable, Identifiable {
    public var kind: String
    public var label: String
    public var displayValue: String?
    public var windowLabel: String?
    public var asOf: String?
    public var verified: Bool

    public var id: String { "\(kind):\(label):\(displayValue ?? "")" }

    public var formattedBadge: String {
        if let displayValue, !displayValue.isEmpty {
            return "\(label) · \(displayValue)"
        }
        return label
    }

    private enum CodingKeys: String, CodingKey {
        case metric, kind, label
        case displayValue, display_value
        case windowLabel, window_label
        case asOf, as_of
        case verified
    }

    public init(
        kind: String,
        label: String,
        displayValue: String? = nil,
        windowLabel: String? = nil,
        asOf: String? = nil,
        verified: Bool = true
    ) {
        self.kind = kind
        self.label = label
        self.displayValue = displayValue
        self.windowLabel = windowLabel
        self.asOf = asOf
        self.verified = verified
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decodeIfPresent(String.self, forKey: .metric)
            ?? c.decodeIfPresent(String.self, forKey: .kind)
            ?? "badge"
        label = try c.decode(String.self, forKey: .label)
        displayValue = try c.decodeIfPresent(String.self, forKey: .displayValue)
            ?? c.decodeIfPresent(String.self, forKey: .display_value)
        windowLabel = try c.decodeIfPresent(String.self, forKey: .windowLabel)
            ?? c.decodeIfPresent(String.self, forKey: .window_label)
        asOf = try c.decodeIfPresent(String.self, forKey: .asOf)
            ?? c.decodeIfPresent(String.self, forKey: .as_of)
        verified = try c.decodeIfPresent(Bool.self, forKey: .verified) ?? true
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .metric)
        try c.encode(label, forKey: .label)
        try c.encodeIfPresent(displayValue, forKey: .displayValue)
        try c.encodeIfPresent(windowLabel, forKey: .windowLabel)
        try c.encodeIfPresent(asOf, forKey: .asOf)
    }
}

// MARK: - Circles

public struct SocialCircle: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var slug: String?
    public var name: String
    public var description: String?
    public var tribe: JadasTribe?
    public var city: String?
    public var memberCount: Int
    public var isMember: Bool

    private enum CodingKeys: String, CodingKey {
        case id, slug, name, description, tribe, city
        case memberCount, member_count
        case joined, isMember, is_member
    }

    public init(
        id: String,
        slug: String? = nil,
        name: String,
        description: String? = nil,
        tribe: JadasTribe? = nil,
        city: String? = nil,
        memberCount: Int = 0,
        isMember: Bool = false
    ) {
        self.id = id
        self.slug = slug
        self.name = name
        self.description = description
        self.tribe = tribe
        self.city = city
        self.memberCount = memberCount
        self.isMember = isMember
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        slug = try c.decodeIfPresent(String.self, forKey: .slug)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        tribe = try c.decodeIfPresent(JadasTribe.self, forKey: .tribe)
        city = try c.decodeIfPresent(String.self, forKey: .city)
        memberCount = try c.decodeIfPresent(Int.self, forKey: .memberCount)
            ?? c.decodeIfPresent(Int.self, forKey: .member_count)
            ?? 0
        isMember = try c.decodeIfPresent(Bool.self, forKey: .joined)
            ?? c.decodeIfPresent(Bool.self, forKey: .isMember)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_member)
            ?? false
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(slug, forKey: .slug)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(description, forKey: .description)
        try c.encodeIfPresent(tribe, forKey: .tribe)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(memberCount, forKey: .memberCount)
        try c.encode(isMember, forKey: .joined)
    }
}

public struct SocialCirclesResponse: Sendable, Hashable, Codable {
    public var circles: [SocialCircle]

    public init(circles: [SocialCircle]) {
        self.circles = circles
    }
}

public struct SocialCircleResponse: Sendable, Hashable, Codable {
    public var circle: SocialCircle

    public init(circle: SocialCircle) {
        self.circle = circle
    }
}

/// Request body matching `circleToggleSchema` on `POST /api/social/circles`.
public struct SocialCircleActionDTO: Sendable, Hashable, Codable {
    public var circleId: String
    public var join: Bool

    public init(circleId: String, join: Bool) {
        self.circleId = circleId
        self.join = join
    }
}

// MARK: - Social Profile

/// Public author/member card matching `SocialProfilePublic` in `lib/social/types.ts`.
public struct SocialProfilePublic: Sendable, Hashable, Codable, Identifiable {
    public var publicProfileId: String
    public var handle: String
    public var displayName: String
    public var bio: String
    public var tribe: JadasTribe
    public var city: String?
    public var followerCount: Int
    public var followingCount: Int
    public var isFollowing: Bool?
    public var badges: [VerifiedFlexChip]

    public var id: String { publicProfileId }

    private enum CodingKeys: String, CodingKey {
        case publicProfileId, public_profile_id, id
        case handle
        case displayName, display_name
        case bio, tribe, city
        case followerCount, follower_count, followersCount, followers_count
        case followingCount, following_count
        case isFollowing, is_following
        case badges
    }

    public init(
        publicProfileId: String,
        handle: String,
        displayName: String = "",
        bio: String = "",
        tribe: JadasTribe = .sweet,
        city: String? = nil,
        followerCount: Int = 0,
        followingCount: Int = 0,
        isFollowing: Bool? = nil,
        badges: [VerifiedFlexChip] = []
    ) {
        self.publicProfileId = publicProfileId
        self.handle = handle
        self.displayName = displayName
        self.bio = bio
        self.tribe = tribe
        self.city = city
        self.followerCount = followerCount
        self.followingCount = followingCount
        self.isFollowing = isFollowing
        self.badges = badges
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        publicProfileId = try c.decodeIfPresent(String.self, forKey: .publicProfileId)
            ?? c.decodeIfPresent(String.self, forKey: .public_profile_id)
            ?? c.decodeIfPresent(String.self, forKey: .id)
            ?? ""
        handle = try c.decodeIfPresent(String.self, forKey: .handle) ?? "member"
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
            ?? c.decodeIfPresent(String.self, forKey: .display_name)
            ?? handle
        bio = try c.decodeIfPresent(String.self, forKey: .bio) ?? ""
        tribe = try c.decodeIfPresent(JadasTribe.self, forKey: .tribe) ?? .sweet
        city = try c.decodeIfPresent(String.self, forKey: .city)
        followerCount = try c.decodeIfPresent(Int.self, forKey: .followerCount)
            ?? c.decodeIfPresent(Int.self, forKey: .follower_count)
            ?? c.decodeIfPresent(Int.self, forKey: .followersCount)
            ?? c.decodeIfPresent(Int.self, forKey: .followers_count)
            ?? 0
        followingCount = try c.decodeIfPresent(Int.self, forKey: .followingCount)
            ?? c.decodeIfPresent(Int.self, forKey: .following_count)
            ?? 0
        isFollowing = try c.decodeIfPresent(Bool.self, forKey: .isFollowing)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_following)
        badges = try c.decodeIfPresent([VerifiedFlexChip].self, forKey: .badges) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(publicProfileId, forKey: .publicProfileId)
        try c.encode(handle, forKey: .handle)
        try c.encode(displayName, forKey: .displayName)
        try c.encode(bio, forKey: .bio)
        try c.encode(tribe, forKey: .tribe)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(followerCount, forKey: .followerCount)
        try c.encode(followingCount, forKey: .followingCount)
        try c.encodeIfPresent(isFollowing, forKey: .isFollowing)
        try c.encode(badges, forKey: .badges)
    }
}

/// Unified viewer/member social profile state decoded from either `/api/social/profile` envelope or flat profile payload.
public struct SocialProfile: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var userId: String
    public var hasProfile: Bool
    public var socialOptedIn: Bool
    public var handle: String
    public var displayName: String?
    public var bio: String?
    public var city: String?
    public var tribe: JadasTribe
    public var avatarUrl: String?
    public var isAdult: Bool
    public var birthDate: String?
    public var flexChips: SocialFlexChipsConfig
    public var verifiedFlexChips: [VerifiedFlexChip]
    public var followersCount: Int
    public var followingCount: Int
    public var postsCount: Int
    public var isFollowing: Bool
    public var circles: [SocialCircle]

    private enum CodingKeys: String, CodingKey {
        // Server envelope keys (`GET`/`PUT /api/social/profile`)
        case adultVerified, adult_verified
        case hasProfile, has_profile
        case socialOptedIn, social_opted_in
        case profile
        case consents
        case badges
        // Flat keys
        case id, publicProfileId, public_profile_id
        case userId, user_id
        case handle
        case displayName, display_name
        case bio, city, tribe
        case avatarUrl, avatar_url
        case isAdult, is_adult, ageVerified, age_verified
        case birthDate, birth_date
        case flexChips, flex_chips, flexChipsConfig
        case verifiedFlexChips, verified_flex_chips
        case followersCount, followers_count, followerCount, follower_count
        case followingCount, following_count
        case postsCount, posts_count
        case isFollowing, is_following
        case circles
    }

    public init(
        id: String,
        userId: String? = nil,
        hasProfile: Bool = true,
        socialOptedIn: Bool = true,
        handle: String,
        displayName: String? = nil,
        bio: String? = nil,
        city: String? = nil,
        tribe: JadasTribe = .sweet,
        avatarUrl: String? = nil,
        isAdult: Bool = false,
        birthDate: String? = nil,
        flexChips: SocialFlexChipsConfig = SocialFlexChipsConfig(),
        verifiedFlexChips: [VerifiedFlexChip] = [],
        followersCount: Int = 0,
        followingCount: Int = 0,
        postsCount: Int = 0,
        isFollowing: Bool = false,
        circles: [SocialCircle] = []
    ) {
        self.id = id
        self.userId = userId ?? id
        self.hasProfile = hasProfile
        self.socialOptedIn = socialOptedIn
        self.handle = handle
        self.displayName = displayName
        self.bio = bio
        self.city = city
        self.tribe = tribe
        self.avatarUrl = avatarUrl
        self.isAdult = isAdult
        self.birthDate = birthDate
        self.flexChips = flexChips
        self.verifiedFlexChips = verifiedFlexChips
        self.followersCount = followersCount
        self.followingCount = followingCount
        self.postsCount = postsCount
        self.isFollowing = isFollowing
        self.circles = circles
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)

        let nestedProfile = try c.decodeIfPresent(SocialProfilePublic.self, forKey: .profile)
        let envelopeAdult = try c.decodeIfPresent(Bool.self, forKey: .adultVerified)
            ?? c.decodeIfPresent(Bool.self, forKey: .adult_verified)
        let envelopeHasProfile = try c.decodeIfPresent(Bool.self, forKey: .hasProfile)
            ?? c.decodeIfPresent(Bool.self, forKey: .has_profile)
        let envelopeOptedIn = try c.decodeIfPresent(Bool.self, forKey: .socialOptedIn)
            ?? c.decodeIfPresent(Bool.self, forKey: .social_opted_in)
        let envelopeConsents = try c.decodeIfPresent(SocialFlexChipsConfig.self, forKey: .consents)
        let envelopeBadges = try c.decodeIfPresent([VerifiedFlexChip].self, forKey: .badges)

        let uid = try c.decodeIfPresent(String.self, forKey: .userId)
            ?? c.decodeIfPresent(String.self, forKey: .user_id)
        let flatId = try c.decodeIfPresent(String.self, forKey: .publicProfileId)
            ?? c.decodeIfPresent(String.self, forKey: .public_profile_id)
            ?? c.decodeIfPresent(String.self, forKey: .id)

        let resolvedId = nestedProfile?.publicProfileId ?? flatId ?? uid ?? ""
        let resolvedHandle = try nestedProfile?.handle
            ?? c.decodeIfPresent(String.self, forKey: .handle)
            ?? ""

        id = resolvedId
        userId = uid ?? resolvedId
        handle = resolvedHandle
        hasProfile = envelopeHasProfile ?? (nestedProfile != nil || !resolvedHandle.isEmpty)
        socialOptedIn = envelopeOptedIn ?? hasProfile
        displayName = try nestedProfile?.displayName
            ?? c.decodeIfPresent(String.self, forKey: .displayName)
            ?? c.decodeIfPresent(String.self, forKey: .display_name)
        bio = try nestedProfile?.bio ?? c.decodeIfPresent(String.self, forKey: .bio)
        city = try nestedProfile?.city ?? c.decodeIfPresent(String.self, forKey: .city)
        tribe = try nestedProfile?.tribe
            ?? c.decodeIfPresent(JadasTribe.self, forKey: .tribe)
            ?? .sweet
        avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
            ?? c.decodeIfPresent(String.self, forKey: .avatar_url)
        isAdult = try envelopeAdult
            ?? c.decodeIfPresent(Bool.self, forKey: .isAdult)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_adult)
            ?? c.decodeIfPresent(Bool.self, forKey: .ageVerified)
            ?? c.decodeIfPresent(Bool.self, forKey: .age_verified)
            ?? false
        birthDate = try c.decodeIfPresent(String.self, forKey: .birthDate)
            ?? c.decodeIfPresent(String.self, forKey: .birth_date)
        flexChips = try envelopeConsents
            ?? c.decodeIfPresent(SocialFlexChipsConfig.self, forKey: .flexChips)
            ?? c.decodeIfPresent(SocialFlexChipsConfig.self, forKey: .flex_chips)
            ?? c.decodeIfPresent(SocialFlexChipsConfig.self, forKey: .flexChipsConfig)
            ?? SocialFlexChipsConfig()
        verifiedFlexChips = try envelopeBadges
            ?? nestedProfile?.badges
            ?? c.decodeIfPresent([VerifiedFlexChip].self, forKey: .verifiedFlexChips)
            ?? c.decodeIfPresent([VerifiedFlexChip].self, forKey: .verified_flex_chips)
            ?? []
        followersCount = try nestedProfile?.followerCount
            ?? c.decodeIfPresent(Int.self, forKey: .followersCount)
            ?? c.decodeIfPresent(Int.self, forKey: .followers_count)
            ?? c.decodeIfPresent(Int.self, forKey: .followerCount)
            ?? c.decodeIfPresent(Int.self, forKey: .follower_count)
            ?? 0
        followingCount = try nestedProfile?.followingCount
            ?? c.decodeIfPresent(Int.self, forKey: .followingCount)
            ?? c.decodeIfPresent(Int.self, forKey: .following_count)
            ?? 0
        postsCount = try c.decodeIfPresent(Int.self, forKey: .postsCount)
            ?? c.decodeIfPresent(Int.self, forKey: .posts_count)
            ?? 0
        isFollowing = try nestedProfile?.isFollowing
            ?? c.decodeIfPresent(Bool.self, forKey: .isFollowing)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_following)
            ?? false
        circles = try c.decodeIfPresent([SocialCircle].self, forKey: .circles) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(userId, forKey: .userId)
        try c.encode(hasProfile, forKey: .hasProfile)
        try c.encode(socialOptedIn, forKey: .socialOptedIn)
        try c.encode(handle, forKey: .handle)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(bio, forKey: .bio)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(tribe, forKey: .tribe)
        try c.encodeIfPresent(avatarUrl, forKey: .avatarUrl)
        try c.encode(isAdult, forKey: .isAdult)
        try c.encodeIfPresent(birthDate, forKey: .birthDate)
        try c.encode(flexChips, forKey: .consents)
        try c.encode(verifiedFlexChips, forKey: .badges)
        try c.encode(followersCount, forKey: .followersCount)
        try c.encode(followingCount, forKey: .followingCount)
        try c.encode(postsCount, forKey: .postsCount)
        try c.encode(isFollowing, forKey: .isFollowing)
        try c.encode(circles, forKey: .circles)
    }
}

public struct SocialPublicProfileResponse: Sendable, Hashable, Codable {
    public var profile: SocialProfilePublic
    public var posts: [SocialPost]

    public init(profile: SocialProfilePublic, posts: [SocialPost] = []) {
        self.profile = profile
        self.posts = posts
    }
}

/// Request body matching `profilePutSchema` on `PUT /api/social/profile`.
public struct SocialProfileUpdateDTO: Sendable, Hashable, Codable {
    public var handle: String
    public var displayName: String
    public var bio: String
    public var tribe: JadasTribe
    public var city: String?
    public var birthDate: String?
    public var consents: SocialFlexChipsConfig

    public init(
        handle: String,
        displayName: String,
        bio: String = "",
        tribe: JadasTribe,
        city: String? = nil,
        birthDate: String? = nil,
        consents: SocialFlexChipsConfig = SocialFlexChipsConfig()
    ) {
        self.handle = Self.sanitizeHandle(handle)
        let trimmedDisplay = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        self.displayName = trimmedDisplay.isEmpty ? self.handle : String(trimmedDisplay.prefix(50))
        self.bio = String(bio.trimmingCharacters(in: .whitespacesAndNewlines).prefix(240))
        self.tribe = tribe
        let trimmedCity = city?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.city = (trimmedCity?.isEmpty == false) ? trimmedCity : nil
        self.birthDate = birthDate
        self.consents = consents
    }

    public static func sanitizeHandle(_ raw: String) -> String {
        let lower = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: "@", with: "")
        let filtered = lower.map { ch -> Character in
            if ("a"..."z").contains(ch) || ("0"..."9").contains(ch) || ch == "_" {
                return ch
            }
            return "_"
        }
        return String(String(filtered).prefix(24))
    }
}

// MARK: - Feed & Posts

public struct SocialRecipeIngredient: Sendable, Hashable, Codable {
    public var name: String
    public var grams: Double?

    public init(name: String, grams: Double? = nil) {
        self.name = name
        self.grams = grams
    }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(),
           let str = try? single.decode(String.self) {
            self.name = str
            self.grams = nil
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.name = try c.decode(String.self, forKey: .name)
        self.grams = try c.decodeIfPresent(Double.self, forKey: .grams)
    }

    private enum CodingKeys: String, CodingKey { case name, grams }
}

/// Recipe structure matching `recipePayloadSchema` in `app/api/social/posts/route.ts`.
public struct SocialRecipeSummary: Sendable, Hashable, Codable {
    public var title: String
    public var kcal: Double?
    public var proteinG: Double?
    public var carbsG: Double?
    public var fatG: Double?
    public var ingredients: [SocialRecipeIngredient]
    public var steps: [String]

    public var kcalPerServing: Double? {
        get { kcal }
        set { kcal = newValue }
    }

    private enum CodingKeys: String, CodingKey {
        case title
        case kcal, kcalPerServing, kcal_per_serving
        case proteinG, protein_g
        case carbsG, carbs_g
        case fatG, fat_g
        case ingredients, steps
    }

    public init(
        title: String,
        kcal: Double? = nil,
        proteinG: Double? = nil,
        carbsG: Double? = nil,
        fatG: Double? = nil,
        ingredients: [SocialRecipeIngredient] = [],
        steps: [String] = []
    ) {
        self.title = title
        self.kcal = kcal
        self.proteinG = proteinG
        self.carbsG = carbsG
        self.fatG = fatG
        self.ingredients = ingredients
        self.steps = steps
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = try c.decode(String.self, forKey: .title)
        kcal = try c.decodeIfPresent(Double.self, forKey: .kcal)
            ?? c.decodeIfPresent(Double.self, forKey: .kcalPerServing)
            ?? c.decodeIfPresent(Double.self, forKey: .kcal_per_serving)
        proteinG = try c.decodeIfPresent(Double.self, forKey: .proteinG)
            ?? c.decodeIfPresent(Double.self, forKey: .protein_g)
        carbsG = try c.decodeIfPresent(Double.self, forKey: .carbsG)
            ?? c.decodeIfPresent(Double.self, forKey: .carbs_g)
        fatG = try c.decodeIfPresent(Double.self, forKey: .fatG)
            ?? c.decodeIfPresent(Double.self, forKey: .fat_g)
        ingredients = try c.decodeIfPresent([SocialRecipeIngredient].self, forKey: .ingredients) ?? []
        steps = try c.decodeIfPresent([String].self, forKey: .steps) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(title, forKey: .title)
        try c.encodeIfPresent(kcal, forKey: .kcal)
        try c.encodeIfPresent(proteinG, forKey: .proteinG)
        try c.encodeIfPresent(carbsG, forKey: .carbsG)
        try c.encodeIfPresent(fatG, forKey: .fatG)
        if !ingredients.isEmpty { try c.encode(ingredients, forKey: .ingredients) }
        if !steps.isEmpty { try c.encode(steps, forKey: .steps) }
    }
}

/// Post item matching `SocialPostView` in `lib/social/types.ts` (and flat fallbacks).
public struct SocialPost: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var authorId: String
    public var authorHandle: String
    public var authorDisplayName: String?
    public var authorAvatarUrl: String?
    public var tribe: JadasTribe
    public var city: String?
    public var caption: String
    public var mediaType: SocialMediaType
    public var mediaUrl: String
    public var thumbnailUrl: String?
    public var mimeType: String?
    public var durationSec: Double?
    public var tags: [String]
    public var mealCostCents: Int?
    public var recipe: SocialRecipeSummary?
    public var flexChips: [VerifiedFlexChip]
    public var spectrumScore: Double?
    public var likesCount: Int
    public var commentsCount: Int
    public var savesCount: Int
    public var isLiked: Bool
    public var isSaved: Bool
    public var isFollowingAuthor: Bool
    public var createdAt: String

    private enum CodingKeys: String, CodingKey {
        case id
        case author
        case authorId, author_id
        case authorHandle, author_handle
        case authorDisplayName, author_display_name
        case authorAvatarUrl, author_avatar_url
        case tribe, city, caption
        case kind, mediaType, media_type
        case mediaUrl, media_url
        case posterUrl, poster_url, thumbnailUrl, thumbnail_url
        case mimeType, mime_type
        case durationSec, duration_sec
        case tags
        case mealCostCents, meal_cost_cents
        case recipePayload, recipe_payload, recipe
        case flexChips, flex_chips, badges
        case spectrumScore, spectrum_score
        case likeCount, likesCount, likes_count
        case commentCount, commentsCount, comments_count
        case saveCount, savesCount, saves_count
        case viewerLiked, isLiked, is_liked, liked
        case viewerSaved, isSaved, is_saved, saved
        case isFollowingAuthor, is_following_author, isFollowing
        case createdAt, created_at
    }

    public init(
        id: String,
        authorId: String,
        authorHandle: String,
        authorDisplayName: String? = nil,
        authorAvatarUrl: String? = nil,
        tribe: JadasTribe,
        city: String? = nil,
        caption: String,
        mediaType: SocialMediaType,
        mediaUrl: String,
        thumbnailUrl: String? = nil,
        mimeType: String? = nil,
        durationSec: Double? = nil,
        tags: [String] = [],
        mealCostCents: Int? = nil,
        recipe: SocialRecipeSummary? = nil,
        flexChips: [VerifiedFlexChip] = [],
        spectrumScore: Double? = nil,
        likesCount: Int = 0,
        commentsCount: Int = 0,
        savesCount: Int = 0,
        isLiked: Bool = false,
        isSaved: Bool = false,
        isFollowingAuthor: Bool = false,
        createdAt: String = ""
    ) {
        self.id = id
        self.authorId = authorId
        self.authorHandle = authorHandle
        self.authorDisplayName = authorDisplayName
        self.authorAvatarUrl = authorAvatarUrl
        self.tribe = tribe
        self.city = city
        self.caption = caption
        self.mediaType = mediaType
        self.mediaUrl = mediaUrl
        self.thumbnailUrl = thumbnailUrl
        self.mimeType = mimeType
        self.durationSec = durationSec
        self.tags = tags
        self.mealCostCents = mealCostCents
        self.recipe = recipe
        self.flexChips = flexChips
        self.spectrumScore = spectrumScore
        self.likesCount = likesCount
        self.commentsCount = commentsCount
        self.savesCount = savesCount
        self.isLiked = isLiked
        self.isSaved = isSaved
        self.isFollowingAuthor = isFollowingAuthor
        self.createdAt = createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)

        let authorObj = try c.decodeIfPresent(SocialProfilePublic.self, forKey: .author)
        authorId = try authorObj?.publicProfileId
            ?? c.decodeIfPresent(String.self, forKey: .authorId)
            ?? c.decodeIfPresent(String.self, forKey: .author_id)
            ?? ""
        authorHandle = try authorObj?.handle
            ?? c.decodeIfPresent(String.self, forKey: .authorHandle)
            ?? c.decodeIfPresent(String.self, forKey: .author_handle)
            ?? "member"
        authorDisplayName = try authorObj?.displayName
            ?? c.decodeIfPresent(String.self, forKey: .authorDisplayName)
            ?? c.decodeIfPresent(String.self, forKey: .author_display_name)
        authorAvatarUrl = try c.decodeIfPresent(String.self, forKey: .authorAvatarUrl)
            ?? c.decodeIfPresent(String.self, forKey: .author_avatar_url)
        tribe = try c.decodeIfPresent(JadasTribe.self, forKey: .tribe)
            ?? authorObj?.tribe
            ?? .sweet
        city = try c.decodeIfPresent(String.self, forKey: .city) ?? authorObj?.city
        caption = try c.decodeIfPresent(String.self, forKey: .caption) ?? ""
        mediaType = try c.decodeIfPresent(SocialMediaType.self, forKey: .kind)
            ?? c.decodeIfPresent(SocialMediaType.self, forKey: .mediaType)
            ?? c.decodeIfPresent(SocialMediaType.self, forKey: .media_type)
            ?? .photo
        mediaUrl = try c.decodeIfPresent(String.self, forKey: .mediaUrl)
            ?? c.decodeIfPresent(String.self, forKey: .media_url)
            ?? ""
        thumbnailUrl = try c.decodeIfPresent(String.self, forKey: .posterUrl)
            ?? c.decodeIfPresent(String.self, forKey: .poster_url)
            ?? c.decodeIfPresent(String.self, forKey: .thumbnailUrl)
            ?? c.decodeIfPresent(String.self, forKey: .thumbnail_url)
        mimeType = try c.decodeIfPresent(String.self, forKey: .mimeType)
            ?? c.decodeIfPresent(String.self, forKey: .mime_type)
        durationSec = try c.decodeIfPresent(Double.self, forKey: .durationSec)
            ?? c.decodeIfPresent(Double.self, forKey: .duration_sec)
        tags = try c.decodeIfPresent([String].self, forKey: .tags) ?? []
        mealCostCents = try c.decodeIfPresent(Int.self, forKey: .mealCostCents)
            ?? c.decodeIfPresent(Int.self, forKey: .meal_cost_cents)
        recipe = try c.decodeIfPresent(SocialRecipeSummary.self, forKey: .recipePayload)
            ?? c.decodeIfPresent(SocialRecipeSummary.self, forKey: .recipe_payload)
            ?? c.decodeIfPresent(SocialRecipeSummary.self, forKey: .recipe)
        flexChips = try authorObj?.badges
            ?? c.decodeIfPresent([VerifiedFlexChip].self, forKey: .flexChips)
            ?? c.decodeIfPresent([VerifiedFlexChip].self, forKey: .flex_chips)
            ?? c.decodeIfPresent([VerifiedFlexChip].self, forKey: .badges)
            ?? []
        spectrumScore = try c.decodeIfPresent(Double.self, forKey: .spectrumScore)
            ?? c.decodeIfPresent(Double.self, forKey: .spectrum_score)
        likesCount = try c.decodeIfPresent(Int.self, forKey: .likeCount)
            ?? c.decodeIfPresent(Int.self, forKey: .likesCount)
            ?? c.decodeIfPresent(Int.self, forKey: .likes_count)
            ?? 0
        commentsCount = try c.decodeIfPresent(Int.self, forKey: .commentCount)
            ?? c.decodeIfPresent(Int.self, forKey: .commentsCount)
            ?? c.decodeIfPresent(Int.self, forKey: .comments_count)
            ?? 0
        savesCount = try c.decodeIfPresent(Int.self, forKey: .saveCount)
            ?? c.decodeIfPresent(Int.self, forKey: .savesCount)
            ?? c.decodeIfPresent(Int.self, forKey: .saves_count)
            ?? 0
        isLiked = try c.decodeIfPresent(Bool.self, forKey: .viewerLiked)
            ?? c.decodeIfPresent(Bool.self, forKey: .isLiked)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_liked)
            ?? c.decodeIfPresent(Bool.self, forKey: .liked)
            ?? false
        isSaved = try c.decodeIfPresent(Bool.self, forKey: .viewerSaved)
            ?? c.decodeIfPresent(Bool.self, forKey: .isSaved)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_saved)
            ?? c.decodeIfPresent(Bool.self, forKey: .saved)
            ?? false
        isFollowingAuthor = try authorObj?.isFollowing
            ?? c.decodeIfPresent(Bool.self, forKey: .isFollowingAuthor)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_following_author)
            ?? c.decodeIfPresent(Bool.self, forKey: .isFollowing)
            ?? false
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
            ?? c.decodeIfPresent(String.self, forKey: .created_at)
            ?? ""
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(authorId, forKey: .authorId)
        try c.encode(authorHandle, forKey: .authorHandle)
        try c.encodeIfPresent(authorDisplayName, forKey: .authorDisplayName)
        try c.encodeIfPresent(authorAvatarUrl, forKey: .authorAvatarUrl)
        try c.encode(tribe, forKey: .tribe)
        try c.encodeIfPresent(city, forKey: .city)
        try c.encode(caption, forKey: .caption)
        try c.encode(mediaType, forKey: .kind)
        try c.encode(mediaUrl, forKey: .mediaUrl)
        try c.encodeIfPresent(thumbnailUrl, forKey: .posterUrl)
        try c.encodeIfPresent(mimeType, forKey: .mimeType)
        try c.encodeIfPresent(durationSec, forKey: .durationSec)
        try c.encode(tags, forKey: .tags)
        try c.encodeIfPresent(mealCostCents, forKey: .mealCostCents)
        try c.encodeIfPresent(recipe, forKey: .recipePayload)
        try c.encode(flexChips, forKey: .badges)
        try c.encodeIfPresent(spectrumScore, forKey: .spectrumScore)
        try c.encode(likesCount, forKey: .likeCount)
        try c.encode(commentsCount, forKey: .commentCount)
        try c.encode(savesCount, forKey: .saveCount)
        try c.encode(isLiked, forKey: .viewerLiked)
        try c.encode(isSaved, forKey: .viewerSaved)
        try c.encode(isFollowingAuthor, forKey: .isFollowingAuthor)
        try c.encode(createdAt, forKey: .createdAt)
    }

    public var formattedCost: String? {
        guard let cents = mealCostCents, cents >= 0 else { return nil }
        return String(format: "$%.2f", Double(cents) / 100.0)
    }
}

public struct SocialFeedResponse: Sendable, Hashable, Codable {
    public var posts: [SocialPost]
    public var nextCursor: String?
    public var totalEligible: Int?

    private enum CodingKeys: String, CodingKey {
        case items, posts
        case nextCursor, next_cursor
        case totalEligible, total_eligible
    }

    public init(posts: [SocialPost], nextCursor: String? = nil, totalEligible: Int? = nil) {
        self.posts = posts
        self.nextCursor = nextCursor
        self.totalEligible = totalEligible
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        posts = try c.decodeIfPresent([SocialPost].self, forKey: .items)
            ?? c.decodeIfPresent([SocialPost].self, forKey: .posts)
            ?? []
        nextCursor = try c.decodeIfPresent(String.self, forKey: .nextCursor)
            ?? c.decodeIfPresent(String.self, forKey: .next_cursor)
        totalEligible = try c.decodeIfPresent(Int.self, forKey: .totalEligible)
            ?? c.decodeIfPresent(Int.self, forKey: .total_eligible)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(posts, forKey: .items)
        try c.encodeIfPresent(nextCursor, forKey: .nextCursor)
        try c.encodeIfPresent(totalEligible, forKey: .totalEligible)
    }
}

public struct SocialPostEnvelope: Sendable, Hashable, Codable {
    public var post: SocialPost

    public init(post: SocialPost) {
        self.post = post
    }
}

// MARK: - Media Upload & Post Creation

/// Body matching `uploadUrlSchema` on `POST /api/social/media/upload-url`.
public struct SocialUploadURLRequest: Sendable, Hashable, Codable {
    public var mimeType: String
    public var byteLength: Int
    public var durationSec: Double?

    public init(mimeType: String, byteLength: Int, durationSec: Double? = nil) {
        self.mimeType = mimeType
        self.byteLength = byteLength
        self.durationSec = durationSec
    }
}

/// Response matching `POST /api/social/media/upload-url`: `{ bucket, path, signedUrl, token }`.
public struct SocialUploadURLResponse: Sendable, Hashable, Codable {
    public var bucket: String?
    public var path: String
    public var signedUrl: String
    public var token: String?
    public var headers: [String: String]?

    public var uploadUrl: String { signedUrl }
    public var storagePath: String { path }

    private enum CodingKeys: String, CodingKey {
        case bucket
        case path, storagePath, storage_path
        case signedUrl, signed_url, uploadUrl, upload_url
        case token, headers
    }

    public init(
        bucket: String? = nil,
        path: String,
        signedUrl: String,
        token: String? = nil,
        headers: [String: String]? = nil
    ) {
        self.bucket = bucket
        self.path = path
        self.signedUrl = signedUrl
        self.token = token
        self.headers = headers
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bucket = try c.decodeIfPresent(String.self, forKey: .bucket)
        path = try c.decodeIfPresent(String.self, forKey: .path)
            ?? c.decodeIfPresent(String.self, forKey: .storagePath)
            ?? c.decode(String.self, forKey: .storage_path)
        signedUrl = try c.decodeIfPresent(String.self, forKey: .signedUrl)
            ?? c.decodeIfPresent(String.self, forKey: .signed_url)
            ?? c.decodeIfPresent(String.self, forKey: .uploadUrl)
            ?? c.decode(String.self, forKey: .upload_url)
        token = try c.decodeIfPresent(String.self, forKey: .token)
        headers = try c.decodeIfPresent([String: String].self, forKey: .headers)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(bucket, forKey: .bucket)
        try c.encode(path, forKey: .path)
        try c.encode(signedUrl, forKey: .signedUrl)
        try c.encodeIfPresent(token, forKey: .token)
        try c.encodeIfPresent(headers, forKey: .headers)
    }
}

/// Body matching `postCreateSchema` on `POST /api/social/posts`.
public struct SocialPostCreateDTO: Sendable, Hashable, Codable {
    public var kind: SocialMediaType
    public var caption: String
    public var mediaPath: String?
    public var posterPath: String?
    public var mimeType: String?
    public var durationSec: Double?
    public var previewFramesBase64: [String]?
    public var tribe: JadasTribe
    public var city: String?
    public var tags: [String]
    public var recipePayload: SocialRecipeSummary?
    public var mealCostCents: Int?

    public init(
        kind: SocialMediaType,
        caption: String,
        mediaPath: String? = nil,
        posterPath: String? = nil,
        mimeType: String? = nil,
        durationSec: Double? = nil,
        previewFramesBase64: [String]? = nil,
        tribe: JadasTribe,
        city: String? = nil,
        tags: [String] = [],
        recipePayload: SocialRecipeSummary? = nil,
        mealCostCents: Int? = nil
    ) {
        self.kind = kind
        self.caption = caption
        self.mediaPath = mediaPath
        self.posterPath = posterPath
        self.mimeType = mimeType
        self.durationSec = durationSec
        self.previewFramesBase64 = previewFramesBase64
        self.tribe = tribe
        self.city = city?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        self.tags = tags
        self.recipePayload = recipePayload
        self.mealCostCents = mealCostCents
    }
}

// MARK: - Interactions & Comments

/// Actions matching `interactSchema` on `POST /api/social/posts/[id]/interact`.
public enum SocialInteractionAction: String, Sendable, Hashable, Codable {
    case like
    case unlike
    case saveRecipe = "save_recipe"
    case follow
    case unfollow
    case notInterested = "not_interested"
    case block
    case report
    case watchEvent = "watch_event"
}

public struct SocialInteractionRequest: Sendable, Hashable, Codable {
    public var action: SocialInteractionAction
    public var reason: String?
    public var watchMs: Int?
    public var completed: Bool?

    public init(
        action: SocialInteractionAction,
        reason: String? = nil,
        watchMs: Int? = nil,
        completed: Bool? = nil
    ) {
        self.action = action
        self.reason = reason
        self.watchMs = watchMs
        self.completed = completed
    }
}

public struct SocialInteractionResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var action: String?
    public var isLiked: Bool?
    public var isSaved: Bool?
    public var isFollowing: Bool?
    public var blockedProfileId: String?

    private enum CodingKeys: String, CodingKey {
        case ok, action
        case liked, isLiked, is_liked
        case saved, isSaved, is_saved
        case following, isFollowing, is_following
        case blockedProfileId, blocked_profile_id
    }

    public init(
        ok: Bool = true,
        action: String? = nil,
        isLiked: Bool? = nil,
        isSaved: Bool? = nil,
        isFollowing: Bool? = nil,
        blockedProfileId: String? = nil
    ) {
        self.ok = ok
        self.action = action
        self.isLiked = isLiked
        self.isSaved = isSaved
        self.isFollowing = isFollowing
        self.blockedProfileId = blockedProfileId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        action = try c.decodeIfPresent(String.self, forKey: .action)
        isLiked = try c.decodeIfPresent(Bool.self, forKey: .liked)
            ?? c.decodeIfPresent(Bool.self, forKey: .isLiked)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_liked)
        isSaved = try c.decodeIfPresent(Bool.self, forKey: .saved)
            ?? c.decodeIfPresent(Bool.self, forKey: .isSaved)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_saved)
        isFollowing = try c.decodeIfPresent(Bool.self, forKey: .following)
            ?? c.decodeIfPresent(Bool.self, forKey: .isFollowing)
            ?? c.decodeIfPresent(Bool.self, forKey: .is_following)
        blockedProfileId = try c.decodeIfPresent(String.self, forKey: .blockedProfileId)
            ?? c.decodeIfPresent(String.self, forKey: .blocked_profile_id)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ok, forKey: .ok)
        try c.encodeIfPresent(action, forKey: .action)
        try c.encodeIfPresent(isLiked, forKey: .liked)
        try c.encodeIfPresent(isSaved, forKey: .saved)
        try c.encodeIfPresent(isFollowing, forKey: .following)
        try c.encodeIfPresent(blockedProfileId, forKey: .blockedProfileId)
    }
}

/// Comment matching `SocialCommentView` in `lib/social/types.ts`.
public struct SocialComment: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var postId: String?
    public var authorId: String?
    public var authorHandle: String
    public var authorDisplayName: String?
    public var tribe: JadasTribe?
    public var body: String
    public var spectrumScore: Double?
    public var createdAt: String

    private struct CommentAuthor: Codable {
        var publicProfileId: String?
        var handle: String?
        var displayName: String?
        var tribe: JadasTribe?
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case postId, post_id
        case author
        case authorId, author_id
        case authorHandle, author_handle
        case authorDisplayName, author_display_name
        case tribe
        case body, text, content
        case spectrumScore, spectrum_score
        case createdAt, created_at
    }

    public init(
        id: String,
        postId: String? = nil,
        authorId: String? = nil,
        authorHandle: String,
        authorDisplayName: String? = nil,
        tribe: JadasTribe? = nil,
        body: String,
        spectrumScore: Double? = nil,
        createdAt: String = ""
    ) {
        self.id = id
        self.postId = postId
        self.authorId = authorId
        self.authorHandle = authorHandle
        self.authorDisplayName = authorDisplayName
        self.tribe = tribe
        self.body = body
        self.spectrumScore = spectrumScore
        self.createdAt = createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        postId = try c.decodeIfPresent(String.self, forKey: .postId)
            ?? c.decodeIfPresent(String.self, forKey: .post_id)
        let nestedAuthor = try c.decodeIfPresent(CommentAuthor.self, forKey: .author)
        authorId = try nestedAuthor?.publicProfileId
            ?? c.decodeIfPresent(String.self, forKey: .authorId)
            ?? c.decodeIfPresent(String.self, forKey: .author_id)
        authorHandle = try nestedAuthor?.handle
            ?? c.decodeIfPresent(String.self, forKey: .authorHandle)
            ?? c.decodeIfPresent(String.self, forKey: .author_handle)
            ?? "member"
        authorDisplayName = try nestedAuthor?.displayName
            ?? c.decodeIfPresent(String.self, forKey: .authorDisplayName)
            ?? c.decodeIfPresent(String.self, forKey: .author_display_name)
        tribe = try nestedAuthor?.tribe ?? c.decodeIfPresent(JadasTribe.self, forKey: .tribe)
        body = try c.decodeIfPresent(String.self, forKey: .body)
            ?? c.decodeIfPresent(String.self, forKey: .text)
            ?? c.decodeIfPresent(String.self, forKey: .content)
            ?? ""
        spectrumScore = try c.decodeIfPresent(Double.self, forKey: .spectrumScore)
            ?? c.decodeIfPresent(Double.self, forKey: .spectrum_score)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
            ?? c.decodeIfPresent(String.self, forKey: .created_at)
            ?? ""
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(postId, forKey: .postId)
        try c.encodeIfPresent(authorId, forKey: .authorId)
        try c.encode(authorHandle, forKey: .authorHandle)
        try c.encodeIfPresent(authorDisplayName, forKey: .authorDisplayName)
        try c.encodeIfPresent(tribe, forKey: .tribe)
        try c.encode(body, forKey: .body)
        try c.encodeIfPresent(spectrumScore, forKey: .spectrumScore)
        try c.encode(createdAt, forKey: .createdAt)
    }
}

public struct SocialCommentsResponse: Sendable, Hashable, Codable {
    public var items: [SocialComment]

    private enum CodingKeys: String, CodingKey { case items, comments }

    public init(items: [SocialComment]) {
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decodeIfPresent([SocialComment].self, forKey: .items)
            ?? c.decodeIfPresent([SocialComment].self, forKey: .comments)
            ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(items, forKey: .items)
    }
}

public struct SocialCommentEnvelope: Sendable, Hashable, Codable {
    public var comment: SocialComment

    public init(comment: SocialComment) {
        self.comment = comment
    }
}

public struct SocialCommentCreateDTO: Sendable, Hashable, Codable {
    public var body: String

    public init(body: String) {
        self.body = body
    }
}

// MARK: - Direct Messages

/// Direct message matching `SocialMessageView` in `lib/social/types.ts`.
public struct SocialMessage: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var conversationId: String?
    public var senderProfileId: String?
    public var senderHandle: String?
    public var senderDisplayName: String?
    public var body: String
    public var sharedPostId: String?
    public var spectrumScore: Double?
    public var createdAt: String

    public var threadId: String? { conversationId }
    public var senderId: String? { senderProfileId }

    private enum CodingKeys: String, CodingKey {
        case id
        case conversationId, conversation_id, threadId, thread_id
        case senderProfileId, sender_profile_id, senderId, sender_id
        case senderHandle, sender_handle
        case senderDisplayName, sender_display_name
        case body, text, content
        case sharedPostId, shared_post_id
        case spectrumScore, spectrum_score
        case createdAt, created_at
    }

    public init(
        id: String,
        conversationId: String? = nil,
        senderProfileId: String? = nil,
        senderHandle: String? = nil,
        senderDisplayName: String? = nil,
        body: String,
        sharedPostId: String? = nil,
        spectrumScore: Double? = nil,
        createdAt: String = ""
    ) {
        self.id = id
        self.conversationId = conversationId
        self.senderProfileId = senderProfileId
        self.senderHandle = senderHandle
        self.senderDisplayName = senderDisplayName
        self.body = body
        self.sharedPostId = sharedPostId
        self.spectrumScore = spectrumScore
        self.createdAt = createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        conversationId = try c.decodeIfPresent(String.self, forKey: .conversationId)
            ?? c.decodeIfPresent(String.self, forKey: .conversation_id)
            ?? c.decodeIfPresent(String.self, forKey: .threadId)
            ?? c.decodeIfPresent(String.self, forKey: .thread_id)
        senderProfileId = try c.decodeIfPresent(String.self, forKey: .senderProfileId)
            ?? c.decodeIfPresent(String.self, forKey: .sender_profile_id)
            ?? c.decodeIfPresent(String.self, forKey: .senderId)
            ?? c.decodeIfPresent(String.self, forKey: .sender_id)
        senderHandle = try c.decodeIfPresent(String.self, forKey: .senderHandle)
            ?? c.decodeIfPresent(String.self, forKey: .sender_handle)
        senderDisplayName = try c.decodeIfPresent(String.self, forKey: .senderDisplayName)
            ?? c.decodeIfPresent(String.self, forKey: .sender_display_name)
        body = try c.decodeIfPresent(String.self, forKey: .body)
            ?? c.decodeIfPresent(String.self, forKey: .text)
            ?? c.decodeIfPresent(String.self, forKey: .content)
            ?? ""
        sharedPostId = try c.decodeIfPresent(String.self, forKey: .sharedPostId)
            ?? c.decodeIfPresent(String.self, forKey: .shared_post_id)
        spectrumScore = try c.decodeIfPresent(Double.self, forKey: .spectrumScore)
            ?? c.decodeIfPresent(Double.self, forKey: .spectrum_score)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
            ?? c.decodeIfPresent(String.self, forKey: .created_at)
            ?? ""
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(conversationId, forKey: .conversationId)
        try c.encodeIfPresent(senderProfileId, forKey: .senderProfileId)
        try c.encodeIfPresent(senderHandle, forKey: .senderHandle)
        try c.encodeIfPresent(senderDisplayName, forKey: .senderDisplayName)
        try c.encode(body, forKey: .body)
        try c.encodeIfPresent(sharedPostId, forKey: .sharedPostId)
        try c.encodeIfPresent(spectrumScore, forKey: .spectrumScore)
        try c.encode(createdAt, forKey: .createdAt)
    }
}

/// Conversation summary item matching `GET /api/social/messages` `conversations` array.
public struct SocialMessageThread: Sendable, Hashable, Codable, Identifiable {
    public var conversationId: String
    public var peer: SocialProfilePublic?
    public var peerId: String
    public var peerHandle: String
    public var peerDisplayName: String?
    public var peerTribe: JadasTribe?
    public var lastMessage: String?
    public var lastMessageView: SocialMessage?
    public var updatedAt: String?

    public var id: String { conversationId }

    private enum CodingKeys: String, CodingKey {
        case conversationId, conversation_id, id
        case peer
        case peerId, peer_id
        case peerHandle, peer_handle
        case peerDisplayName, peer_display_name
        case peerTribe, peer_tribe
        case lastMessage, last_message
        case updatedAt, updated_at
    }

    public init(
        conversationId: String,
        peer: SocialProfilePublic? = nil,
        peerId: String? = nil,
        peerHandle: String? = nil,
        peerDisplayName: String? = nil,
        peerTribe: JadasTribe? = nil,
        lastMessage: String? = nil,
        lastMessageView: SocialMessage? = nil,
        updatedAt: String? = nil
    ) {
        self.conversationId = conversationId
        self.peer = peer
        self.peerId = peerId ?? peer?.publicProfileId ?? ""
        self.peerHandle = peerHandle ?? peer?.handle ?? "member"
        self.peerDisplayName = peerDisplayName ?? peer?.displayName
        self.peerTribe = peerTribe ?? peer?.tribe
        self.lastMessage = lastMessage ?? lastMessageView?.body
        self.lastMessageView = lastMessageView
        self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversationId = try c.decodeIfPresent(String.self, forKey: .conversationId)
            ?? c.decodeIfPresent(String.self, forKey: .conversation_id)
            ?? c.decode(String.self, forKey: .id)
        peer = try c.decodeIfPresent(SocialProfilePublic.self, forKey: .peer)
        peerId = try peer?.publicProfileId
            ?? c.decodeIfPresent(String.self, forKey: .peerId)
            ?? c.decodeIfPresent(String.self, forKey: .peer_id)
            ?? ""
        peerHandle = try peer?.handle
            ?? c.decodeIfPresent(String.self, forKey: .peerHandle)
            ?? c.decodeIfPresent(String.self, forKey: .peer_handle)
            ?? "member"
        peerDisplayName = try peer?.displayName
            ?? c.decodeIfPresent(String.self, forKey: .peerDisplayName)
            ?? c.decodeIfPresent(String.self, forKey: .peer_display_name)
        peerTribe = try peer?.tribe
            ?? c.decodeIfPresent(JadasTribe.self, forKey: .peerTribe)
            ?? c.decodeIfPresent(JadasTribe.self, forKey: .peer_tribe)
        if let msgObj = try? c.decodeIfPresent(SocialMessage.self, forKey: .lastMessage) {
            lastMessageView = msgObj
            lastMessage = msgObj.body
        } else if let msgObj = try? c.decodeIfPresent(SocialMessage.self, forKey: .last_message) {
            lastMessageView = msgObj
            lastMessage = msgObj.body
        } else {
            lastMessageView = nil
            lastMessage = try c.decodeIfPresent(String.self, forKey: .lastMessage)
                ?? c.decodeIfPresent(String.self, forKey: .last_message)
        }
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt)
            ?? c.decodeIfPresent(String.self, forKey: .updated_at)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(conversationId, forKey: .conversationId)
        try c.encodeIfPresent(peer, forKey: .peer)
        if peer == nil {
            try c.encode(peerId, forKey: .peerId)
            try c.encode(peerHandle, forKey: .peerHandle)
            try c.encodeIfPresent(peerDisplayName, forKey: .peerDisplayName)
            try c.encodeIfPresent(peerTribe, forKey: .peerTribe)
        }
        if let lastMessageView {
            try c.encode(lastMessageView, forKey: .lastMessage)
        } else {
            try c.encodeIfPresent(lastMessage, forKey: .lastMessage)
        }
        try c.encodeIfPresent(updatedAt, forKey: .updatedAt)
    }
}

public struct SocialMessagesResponse: Sendable, Hashable, Codable {
    public var conversations: [SocialMessageThread]
    public var conversationId: String?
    public var messages: [SocialMessage]

    public var threads: [SocialMessageThread] { conversations }

    private enum CodingKeys: String, CodingKey {
        case conversations, threads
        case conversationId, conversation_id
        case messages
    }

    public init(
        conversations: [SocialMessageThread] = [],
        conversationId: String? = nil,
        messages: [SocialMessage] = []
    ) {
        self.conversations = conversations
        self.conversationId = conversationId
        self.messages = messages
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversations = try c.decodeIfPresent([SocialMessageThread].self, forKey: .conversations)
            ?? c.decodeIfPresent([SocialMessageThread].self, forKey: .threads)
            ?? []
        conversationId = try c.decodeIfPresent(String.self, forKey: .conversationId)
            ?? c.decodeIfPresent(String.self, forKey: .conversation_id)
        messages = try c.decodeIfPresent([SocialMessage].self, forKey: .messages) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(conversations, forKey: .conversations)
        try c.encodeIfPresent(conversationId, forKey: .conversationId)
        try c.encode(messages, forKey: .messages)
    }
}

public struct SocialMessageEnvelope: Sendable, Hashable, Codable {
    public var message: SocialMessage

    public init(message: SocialMessage) {
        self.message = message
    }
}

/// Request body matching `dmSendSchema` on `POST /api/social/messages`.
public struct SocialMessageSendDTO: Sendable, Hashable, Codable {
    public var conversationId: String?
    public var recipientProfileId: String?
    public var recipientHandle: String?
    public var body: String
    public var sharedPostId: String?

    public init(
        conversationId: String? = nil,
        recipientProfileId: String? = nil,
        recipientHandle: String? = nil,
        body: String,
        sharedPostId: String? = nil
    ) {
        self.conversationId = conversationId
        self.recipientProfileId = recipientProfileId
        self.recipientHandle = recipientHandle.map(SocialProfileUpdateDTO.sanitizeHandle)?.nilIfEmpty
        self.body = body
        self.sharedPostId = sharedPostId
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
