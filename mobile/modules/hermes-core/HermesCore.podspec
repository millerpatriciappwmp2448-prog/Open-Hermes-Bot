Pod::Spec.new do |s|
  s.name           = 'HermesCore'
  s.version        = '1.0.0'
  s.summary        = 'Shared pure-Swift iOS native core primitives for Hermes native modules'
  s.description    = 'Provides shared proxy, WebKit store isolation, Keychain vault, networking, and audio routing primitives.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Hermes Bot'
  s.homepage       = 'https://github.com/yjlsx/Open-Hermes-Bot'
  s.platforms      = { :ios => '17.0' }
  s.source         = { :path => '.' }
  s.source_files   = 'Sources/**/*.swift'
  s.swift_version  = '5.9'
  s.frameworks     = 'AudioToolbox', 'AVFoundation', 'CoreGraphics', 'Foundation', 'Intents', 'Network', 'Security', 'UIKit', 'UserNotifications', 'WebKit'
end
