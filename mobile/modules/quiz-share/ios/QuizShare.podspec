Pod::Spec.new do |s|
  s.name = 'QuizShare'
  s.version = '1.0.0'
  s.summary = 'Share WorldGuessr quiz challenges with a result card preview.'
  s.homepage = 'https://www.worldguessr.com'
  s.source = { :git => 'https://github.com/codergautam/worldguessr.git' }
  s.license = { :type => 'Proprietary' }
  s.author = 'CoderGautam LLC'
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
